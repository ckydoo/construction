-- Exported unchanged from the live migration history: 202610150009 m1_invitation_membership_rpc.
-- M1-003: Tenant Invitations and Membership Management RPCs
grant m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner to postgres;
-- 1. rpc_private.create_invitation
create or replace function rpc_private.create_invitation(
  p_tenant_id uuid,
  p_email text,
  p_role_id uuid,
  p_resend boolean default false,
  p_idempotency_key text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer volatile set search_path=''
as $$
declare
  v_user record;
  v_email text;
  v_caller_membership_id uuid;
  v_caller_is_owner boolean;
  v_target_role record;
  v_already_member boolean;
  v_existing_invitation record;
  v_raw_token text;
  v_token_hash bytea;
  v_invitation record;
  v_fingerprint bytea;
  v_existing_idem record;
  v_result jsonb;
begin
  -- 1. Validate caller identity via live database state in auth.users
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  -- 2. Input validation
  if p_tenant_id is null then
    raise exception 'tenant_id is required' using errcode = '22023';
  end if;

  if p_email is null or char_length(btrim(p_email)) < 3 or char_length(p_email) > 320 then
    raise exception 'invalid email address' using errcode = '22023';
  end if;

  v_email := lower(btrim(p_email));
  if not (v_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'invalid email address format' using errcode = '22023';
  end if;

  if p_role_id is null then
    raise exception 'role_id is required' using errcode = '22023';
  end if;

  -- 3. Tenant membership and permission check
  v_caller_membership_id := security.active_membership_id(p_tenant_id);
  if v_caller_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'memberships.manage') then
    raise exception 'forbidden: caller lacks memberships.manage permission' using errcode = '42501';
  end if;

  -- 4. Validate target role exists in the target tenant and is active
  select * into v_target_role from iam.roles
  where tenant_id = p_tenant_id and id = p_role_id;

  if v_target_role.id is null or v_target_role.state != 'active' then
    raise exception 'target role not found or not active in this tenant' using errcode = '22023';
  end if;

  -- 5. Owner escalation check: non-owners cannot invite with an Owner role
  if v_target_role.is_owner_role = true then
    select exists (
      select 1 from iam.membership_roles mr
      join iam.roles r on (r.tenant_id, r.id) = (mr.tenant_id, mr.role_id)
      where mr.tenant_id = p_tenant_id
        and mr.membership_id = v_caller_membership_id
        and r.is_owner_role = true
        and r.state = 'active'
    ) into v_caller_is_owner;

    if not v_caller_is_owner then
      raise exception 'forbidden: non-owner administrator cannot invite or assign owner role' using errcode = '42501';
    end if;
  end if;

  -- 6. Check if email is already an active member of this tenant
  select exists (
    select 1 from iam.memberships m
    join iam.identity_refs i on i.user_id = m.user_id
    where m.tenant_id = p_tenant_id
      and i.email = v_email
      and m.state = 'active'
  ) into v_already_member;

  if v_already_member then
    raise exception 'user is already an active member of this tenant' using errcode = '23505';
  end if;

  -- 7. Idempotency handling (if key provided)
  if p_idempotency_key is not null and char_length(btrim(p_idempotency_key)) > 0 then
    v_fingerprint := extensions.digest(
      p_tenant_id::text || '|' || v_email || '|' || p_role_id::text || '|' || coalesce(p_resend, false)::text,
      'sha256'
    );

    select * into v_existing_idem from operations.idempotency_records
    where scope = 'tenant'
      and actor_user_id = v_user.user_id
      and operation_key = 'invitation.create'
      and idempotency_key = p_idempotency_key
    for update;

    if v_existing_idem.id is not null then
      if v_existing_idem.state = 'completed' then
        if v_existing_idem.request_fingerprint = v_fingerprint then
          perform set_config('response.status', v_existing_idem.response_status::text, true);
          return v_existing_idem.response_body;
        else
          raise exception 'idempotency key reused with different payload' using errcode = '23505';
        end if;
      elsif v_existing_idem.state = 'in_progress' and v_existing_idem.locked_until > clock_timestamp() then
        raise exception 'concurrent request in progress with same idempotency key' using errcode = '23505';
      end if;
    else
      insert into operations.idempotency_records (
        scope, actor_user_id, operation_key, idempotency_key, request_fingerprint,
        state, locked_until, expires_at, tenant_id
      ) values (
        'tenant', v_user.user_id, 'invitation.create', p_idempotency_key, v_fingerprint,
        'in_progress', clock_timestamp() + interval '30 seconds', clock_timestamp() + interval '24 hours', p_tenant_id
      );
    end if;
  end if;

  -- 8. Existing pending invitation check
  select * into v_existing_invitation
  from iam.invitations
  where tenant_id = p_tenant_id and email = v_email and state = 'pending'
  for update;

  if v_existing_invitation.id is not null then
    if not coalesce(p_resend, false) then
      raise exception 'a pending invitation already exists for this email in this tenant' using errcode = '23505';
    else
      -- Resend path: rotate token and extend expiry
      v_raw_token := encode(extensions.gen_random_bytes(32), 'hex');
      v_token_hash := extensions.digest(v_raw_token, 'sha256');

      update iam.invitations
      set invitation_token_hash = v_token_hash,
          role_id = p_role_id,
          expires_at = clock_timestamp() + interval '7 days',
          resend_count = resend_count + 1,
          last_resent_at = clock_timestamp(),
          updated_at = clock_timestamp(),
          version = version + 1
      where id = v_existing_invitation.id
      returning * into v_invitation;

      -- Write outbox event for asynchronous email delivery
      insert into operations.outbox_events (
        tenant_id, aggregate_type, aggregate_id, event_type, event_version,
        payload, request_id
      ) values (
        p_tenant_id, 'invitation', v_invitation.id::text, 'invitation.resent', 1,
        jsonb_build_object(
          'invitation_id', v_invitation.id,
          'tenant_id', p_tenant_id,
          'email', v_email,
          'role_id', p_role_id,
          'raw_token', v_raw_token,
          'expires_at', v_invitation.expires_at,
          'resend_count', v_invitation.resend_count,
          'invited_by', v_user.user_id
        ),
        coalesce(p_request_id, gen_random_uuid())
      );

      -- Write audit event
      insert into operations.audit_events (
        tenant_id, scope, actor_user_id, actor_membership_id, request_id,
        correlation_id, action, target_type, target_id, outcome, details
      ) values (
        p_tenant_id, 'tenant', v_user.user_id, v_caller_membership_id,
        coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
        'invitation.resent', 'invitation', v_invitation.id::text, 'succeeded',
        jsonb_build_object('email', v_email, 'role_id', p_role_id, 'resend_count', v_invitation.resend_count)
      );

      v_result := jsonb_build_object(
        'invitation_id', v_invitation.id,
        'email', v_invitation.email::text,
        'role_id', v_invitation.role_id,
        'expires_at', v_invitation.expires_at,
        'state', v_invitation.state,
        'resend_count', v_invitation.resend_count
      );

      if p_idempotency_key is not null and char_length(btrim(p_idempotency_key)) > 0 then
        update operations.idempotency_records
        set state = 'completed',
            response_status = 200,
            response_body = v_result,
            updated_at = clock_timestamp()
        where scope = 'tenant' and actor_user_id = v_user.user_id
          and operation_key = 'invitation.create' and idempotency_key = p_idempotency_key;
      end if;

      perform set_config('response.status', '200', true);
      return v_result;
    end if;
  else
    -- Fresh invitation path
    v_raw_token := encode(extensions.gen_random_bytes(32), 'hex');
    v_token_hash := extensions.digest(v_raw_token, 'sha256');

    insert into iam.invitations (
      tenant_id, email, role_id, invitation_token_hash, state,
      expires_at, invited_by, invited_at
    ) values (
      p_tenant_id, v_email, p_role_id, v_token_hash, 'pending',
      clock_timestamp() + interval '7 days', v_user.user_id, clock_timestamp()
    ) returning * into v_invitation;

    -- Write outbox event for asynchronous email delivery
    insert into operations.outbox_events (
      tenant_id, aggregate_type, aggregate_id, event_type, event_version,
      payload, request_id
    ) values (
      p_tenant_id, 'invitation', v_invitation.id::text, 'invitation.created', 1,
      jsonb_build_object(
        'invitation_id', v_invitation.id,
        'tenant_id', p_tenant_id,
        'email', v_email,
        'role_id', p_role_id,
        'raw_token', v_raw_token,
        'expires_at', v_invitation.expires_at,
        'invited_by', v_user.user_id
      ),
      coalesce(p_request_id, gen_random_uuid())
    );

    -- Write audit event
    insert into operations.audit_events (
      tenant_id, scope, actor_user_id, actor_membership_id, request_id,
      correlation_id, action, target_type, target_id, outcome, details
    ) values (
      p_tenant_id, 'tenant', v_user.user_id, v_caller_membership_id,
      coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
      'invitation.created', 'invitation', v_invitation.id::text, 'succeeded',
      jsonb_build_object('email', v_email, 'role_id', p_role_id)
    );

    v_result := jsonb_build_object(
      'invitation_id', v_invitation.id,
      'email', v_invitation.email::text,
      'role_id', v_invitation.role_id,
      'expires_at', v_invitation.expires_at,
      'state', v_invitation.state
    );

    if p_idempotency_key is not null and char_length(btrim(p_idempotency_key)) > 0 then
      update operations.idempotency_records
      set state = 'completed',
          response_status = 201,
          response_body = v_result,
          updated_at = clock_timestamp()
      where scope = 'tenant' and actor_user_id = v_user.user_id
        and operation_key = 'invitation.create' and idempotency_key = p_idempotency_key;
    end if;

    perform set_config('response.status', '201', true);
    return v_result;
  end if;
end;
$$;
alter function rpc_private.create_invitation(uuid,text,uuid,boolean,text,uuid,uuid) owner to m1_iam_owner;
revoke all on function rpc_private.create_invitation(uuid,text,uuid,boolean,text,uuid,uuid) from public, anon, authenticated;
grant execute on function rpc_private.create_invitation(uuid,text,uuid,boolean,text,uuid,uuid) to authenticated;
-- 2. rpc_private.revoke_invitation
create or replace function rpc_private.revoke_invitation(
  p_tenant_id uuid,
  p_invitation_id uuid,
  p_reason text default null,
  p_idempotency_key text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer volatile set search_path=''
as $$
declare
  v_user record;
  v_caller_membership_id uuid;
  v_invitation record;
  v_result jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  if p_tenant_id is null or p_invitation_id is null then
    raise exception 'tenant_id and invitation_id are required' using errcode = '22023';
  end if;

  v_caller_membership_id := security.active_membership_id(p_tenant_id);
  if v_caller_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'memberships.manage') then
    raise exception 'forbidden: caller lacks memberships.manage permission' using errcode = '42501';
  end if;

  select * into v_invitation
  from iam.invitations
  where tenant_id = p_tenant_id and id = p_invitation_id
  for update;

  if v_invitation.id is null then
    raise exception 'invitation not found' using errcode = 'P0002';
  end if;

  if v_invitation.state != 'pending' then
    raise exception 'invitation is not pending' using errcode = '23505';
  end if;

  update iam.invitations
  set state = 'revoked',
      revoked_at = clock_timestamp(),
      revoked_by = v_user.user_id,
      revocation_reason = p_reason,
      updated_at = clock_timestamp(),
      version = version + 1
  where id = v_invitation.id
  returning * into v_invitation;

  insert into operations.outbox_events (
    tenant_id, aggregate_type, aggregate_id, event_type, event_version,
    payload, request_id
  ) values (
    p_tenant_id, 'invitation', v_invitation.id::text, 'invitation.revoked', 1,
    jsonb_build_object(
      'invitation_id', v_invitation.id,
      'tenant_id', p_tenant_id,
      'email', v_invitation.email::text,
      'revoked_by', v_user.user_id,
      'revocation_reason', p_reason
    ),
    coalesce(p_request_id, gen_random_uuid())
  );

  insert into operations.audit_events (
    tenant_id, scope, actor_user_id, actor_membership_id, request_id,
    correlation_id, action, target_type, target_id, outcome, details
  ) values (
    p_tenant_id, 'tenant', v_user.user_id, v_caller_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'invitation.revoked', 'invitation', v_invitation.id::text, 'succeeded',
    jsonb_build_object('invitation_id', v_invitation.id, 'reason', p_reason)
  );

  v_result := jsonb_build_object(
    'invitation_id', v_invitation.id,
    'state', 'revoked',
    'revoked_at', v_invitation.revoked_at
  );

  perform set_config('response.status', '200', true);
  return v_result;
end;
$$;
alter function rpc_private.revoke_invitation(uuid,uuid,text,text,uuid,uuid) owner to m1_iam_owner;
revoke all on function rpc_private.revoke_invitation(uuid,uuid,text,text,uuid,uuid) from public, anon, authenticated;
grant execute on function rpc_private.revoke_invitation(uuid,uuid,text,text,uuid,uuid) to authenticated;
-- 3. rpc_private.accept_invitation
create or replace function rpc_private.accept_invitation(
  p_raw_token text,
  p_idempotency_key text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer volatile set search_path=''
as $$
declare
  v_user record;
  v_token_hash bytea;
  v_invitation record;
  v_tenant record;
  v_membership_id uuid;
  v_already_member boolean;
  v_result jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  if p_raw_token is null or char_length(btrim(p_raw_token)) < 16 then
    raise exception 'invalid invitation token' using errcode = '22023';
  end if;

  v_token_hash := extensions.digest(btrim(p_raw_token), 'sha256');

  select * into v_invitation
  from iam.invitations
  where invitation_token_hash = v_token_hash
  for update;

  if v_invitation.id is null then
    raise exception 'invitation token not found or invalid' using errcode = 'P0002';
  end if;

  if v_invitation.state = 'revoked' then
    raise exception 'invitation has been revoked' using errcode = '23505';
  end if;

  if v_invitation.state = 'accepted' then
    raise exception 'invitation has already been accepted' using errcode = '23505';
  end if;

  if v_invitation.expires_at <= clock_timestamp() or v_invitation.state = 'expired' then
    if v_invitation.state = 'pending' then
      update iam.invitations set state = 'expired', updated_at = clock_timestamp() where id = v_invitation.id;
    end if;
    raise exception 'invitation has expired' using errcode = '23505';
  end if;

  if v_invitation.state != 'pending' then
    raise exception 'invitation is not pending' using errcode = '23505';
  end if;

  -- MANDATORY EMAIL MATCHING INVARIANT
  if lower(btrim(v_user.email)) != lower(btrim(v_invitation.email::text)) then
    raise exception 'invitation email mismatch: authenticated account does not match invitation recipient' using errcode = '42501';
  end if;

  -- Validate tenant is active
  select * into v_tenant from platform.tenants where id = v_invitation.tenant_id;
  if v_tenant.id is null or v_tenant.lifecycle_state != 'active' then
    raise exception 'target tenant is not active' using errcode = '22023';
  end if;

  -- Ensure user is not already a member
  select exists (
    select 1 from iam.memberships
    where tenant_id = v_invitation.tenant_id and user_id = v_user.user_id
  ) into v_already_member;

  if v_already_member then
    raise exception 'user is already a member of this tenant' using errcode = '23505';
  end if;

  -- Upsert identity_ref
  insert into iam.identity_refs (user_id, email, email_verified_at, identity_state)
  values (v_user.user_id, lower(btrim(v_user.email)), v_user.email_verified_at, 'active')
  on conflict (user_id) do update set
    email = lower(btrim(excluded.email)),
    email_verified_at = excluded.email_verified_at,
    identity_state = 'active',
    updated_at = clock_timestamp();

  -- Create membership
  v_membership_id := gen_random_uuid();
  insert into iam.memberships (
    id, tenant_id, user_id, state, created_by, updated_by, state_changed_by, joined_at
  ) values (
    v_membership_id, v_invitation.tenant_id, v_user.user_id, 'active',
    v_user.user_id, v_user.user_id, v_user.user_id, clock_timestamp()
  );

  -- Assign role
  insert into iam.membership_roles (
    tenant_id, membership_id, role_id, created_by
  ) values (
    v_invitation.tenant_id, v_membership_id, v_invitation.role_id, v_user.user_id
  );

  -- Finalize invitation
  update iam.invitations
  set state = 'accepted',
      accepted_at = clock_timestamp(),
      accepted_by = v_user.user_id,
      accepted_membership_id = v_membership_id,
      updated_at = clock_timestamp(),
      version = version + 1
  where id = v_invitation.id;

  -- Audit event
  insert into operations.audit_events (
    tenant_id, scope, actor_user_id, actor_membership_id, request_id,
    correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_invitation.tenant_id, 'tenant', v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'invitation.accepted', 'membership', v_membership_id::text, 'succeeded',
    jsonb_build_object('invitation_id', v_invitation.id, 'role_id', v_invitation.role_id)
  );

  -- Outbox event
  insert into operations.outbox_events (
    tenant_id, aggregate_type, aggregate_id, event_type, event_version,
    payload, request_id
  ) values (
    v_invitation.tenant_id, 'membership', v_membership_id::text, 'invitation.accepted', 1,
    jsonb_build_object(
      'tenant_id', v_invitation.tenant_id,
      'membership_id', v_membership_id,
      'user_id', v_user.user_id,
      'role_id', v_invitation.role_id,
      'invitation_id', v_invitation.id
    ),
    coalesce(p_request_id, gen_random_uuid())
  );

  v_result := jsonb_build_object(
    'tenant_id', v_invitation.tenant_id,
    'membership_id', v_membership_id,
    'role_id', v_invitation.role_id,
    'accepted_at', clock_timestamp()
  );

  perform set_config('response.status', '200', true);
  return v_result;
end;
$$;
alter function rpc_private.accept_invitation(text,text,uuid,uuid) owner to m1_iam_owner;
revoke all on function rpc_private.accept_invitation(text,text,uuid,uuid) from public, anon, authenticated;
grant execute on function rpc_private.accept_invitation(text,text,uuid,uuid) to authenticated;
-- 4. rpc_private.set_membership_state
create or replace function rpc_private.set_membership_state(
  p_tenant_id uuid,
  p_membership_id uuid,
  p_new_state text,
  p_reason text default null,
  p_idempotency_key text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer volatile set search_path=''
as $$
declare
  v_user record;
  v_caller_membership_id uuid;
  v_membership record;
  v_is_target_owner boolean;
  v_remaining_owners integer;
  v_ended_at timestamptz;
  v_result jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  if p_tenant_id is null or p_membership_id is null or p_new_state is null then
    raise exception 'tenant_id, membership_id, and new_state are required' using errcode = '22023';
  end if;

  if p_new_state not in ('active', 'suspended', 'inactive') then
    raise exception 'invalid membership state: must be active, suspended, or inactive' using errcode = '22023';
  end if;

  v_caller_membership_id := security.active_membership_id(p_tenant_id);
  if v_caller_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'memberships.manage') then
    raise exception 'forbidden: caller lacks memberships.manage permission' using errcode = '42501';
  end if;

  -- Concurrency control: serialize owner-state changes on the tenant's owner role row
  perform 1 from iam.roles
  where tenant_id = p_tenant_id and is_owner_role = true and state = 'active'
  for update;

  select * into v_membership
  from iam.memberships
  where tenant_id = p_tenant_id and id = p_membership_id
  for update;

  if v_membership.id is null then
    raise exception 'membership not found' using errcode = 'P0002';
  end if;

  -- Check if target membership holds an active owner role
  select exists (
    select 1 from iam.membership_roles mr
    join iam.roles r on (r.tenant_id, r.id) = (mr.tenant_id, mr.role_id)
    where mr.tenant_id = p_tenant_id
      and mr.membership_id = p_membership_id
      and r.is_owner_role = true
      and r.state = 'active'
  ) into v_is_target_owner;

  -- LAST ACTIVE OWNER IMMUNITY CHECK
  if v_is_target_owner and v_membership.state = 'active' and p_new_state in ('suspended', 'inactive') then
    select count(distinct m.id) into v_remaining_owners
    from iam.membership_roles mr
    join iam.roles r on (r.tenant_id, r.id) = (mr.tenant_id, mr.role_id)
    join iam.memberships m on (m.tenant_id, m.id) = (mr.tenant_id, mr.membership_id)
    where mr.tenant_id = p_tenant_id
      and r.is_owner_role = true
      and r.state = 'active'
      and m.state = 'active'
      and m.id != p_membership_id;

    if v_remaining_owners = 0 then
      raise exception 'cannot suspend or deactivate the last active owner of the tenant' using errcode = '23505';
    end if;
  end if;

  -- ended_at invariant: ((state='inactive')=(ended_at is not null))
  if p_new_state = 'inactive' then
    v_ended_at := clock_timestamp();
  else
    v_ended_at := null;
  end if;

  update iam.memberships
  set state = p_new_state,
      state_reason = p_reason,
      state_changed_at = clock_timestamp(),
      state_changed_by = v_user.user_id,
      ended_at = v_ended_at,
      updated_at = clock_timestamp(),
      updated_by = v_user.user_id,
      version = version + 1
  where id = v_membership.id
  returning * into v_membership;

  -- Audit event
  insert into operations.audit_events (
    tenant_id, scope, actor_user_id, actor_membership_id, request_id,
    correlation_id, action, target_type, target_id, outcome, details
  ) values (
    p_tenant_id, 'tenant', v_user.user_id, v_caller_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'membership.state_changed', 'membership', v_membership.id::text, 'succeeded',
    jsonb_build_object('new_state', p_new_state, 'reason', p_reason)
  );

  -- Outbox event
  insert into operations.outbox_events (
    tenant_id, aggregate_type, aggregate_id, event_type, event_version,
    payload, request_id
  ) values (
    p_tenant_id, 'membership', v_membership.id::text, 'membership.state_changed', 1,
    jsonb_build_object(
      'tenant_id', p_tenant_id,
      'membership_id', v_membership.id,
      'new_state', p_new_state,
      'changed_by', v_user.user_id
    ),
    coalesce(p_request_id, gen_random_uuid())
  );

  v_result := jsonb_build_object(
    'tenant_id', p_tenant_id,
    'membership_id', v_membership.id,
    'state', v_membership.state,
    'state_changed_at', v_membership.state_changed_at
  );

  perform set_config('response.status', '200', true);
  return v_result;
end;
$$;
alter function rpc_private.set_membership_state(uuid,uuid,text,text,text,uuid,uuid) owner to m1_iam_owner;
revoke all on function rpc_private.set_membership_state(uuid,uuid,text,text,text,uuid,uuid) from public, anon, authenticated;
grant execute on function rpc_private.set_membership_state(uuid,uuid,text,text,text,uuid,uuid) to authenticated;
-- 5. rpc_private.assign_membership_role
create or replace function rpc_private.assign_membership_role(
  p_tenant_id uuid,
  p_membership_id uuid,
  p_role_id uuid,
  p_idempotency_key text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer volatile set search_path=''
as $$
declare
  v_user record;
  v_caller_membership_id uuid;
  v_caller_is_owner boolean;
  v_target_role record;
  v_target_membership record;
  v_result jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  if p_tenant_id is null or p_membership_id is null or p_role_id is null then
    raise exception 'tenant_id, membership_id, and role_id are required' using errcode = '22023';
  end if;

  v_caller_membership_id := security.active_membership_id(p_tenant_id);
  if v_caller_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'roles.manage') then
    raise exception 'forbidden: caller lacks roles.manage permission' using errcode = '42501';
  end if;

  select * into v_target_role
  from iam.roles
  where tenant_id = p_tenant_id and id = p_role_id;

  if v_target_role.id is null or v_target_role.state != 'active' then
    raise exception 'target role not found or not active in this tenant' using errcode = '22023';
  end if;

  select * into v_target_membership
  from iam.memberships
  where tenant_id = p_tenant_id and id = p_membership_id;

  if v_target_membership.id is null or v_target_membership.state != 'active' then
    raise exception 'target membership not found or not active in this tenant' using errcode = '22023';
  end if;

  -- Owner role assignment check: caller MUST be an active Owner
  if v_target_role.is_owner_role = true then
    select exists (
      select 1 from iam.membership_roles mr
      join iam.roles r on (r.tenant_id, r.id) = (mr.tenant_id, mr.role_id)
      where mr.tenant_id = p_tenant_id
        and mr.membership_id = v_caller_membership_id
        and r.is_owner_role = true
        and r.state = 'active'
    ) into v_caller_is_owner;

    if not v_caller_is_owner then
      raise exception 'forbidden: non-owner administrator cannot assign owner role' using errcode = '42501';
    end if;
  end if;

  -- Insert role assignment
  insert into iam.membership_roles (
    tenant_id, membership_id, role_id, created_by
  ) values (
    p_tenant_id, p_membership_id, p_role_id, v_user.user_id
  ) on conflict (tenant_id, membership_id, role_id) do nothing;

  -- Audit event
  insert into operations.audit_events (
    tenant_id, scope, actor_user_id, actor_membership_id, request_id,
    correlation_id, action, target_type, target_id, outcome, details
  ) values (
    p_tenant_id, 'tenant', v_user.user_id, v_caller_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'membership.role_assigned', 'membership_role', p_membership_id::text, 'succeeded',
    jsonb_build_object('role_id', p_role_id)
  );

  -- Outbox event
  insert into operations.outbox_events (
    tenant_id, aggregate_type, aggregate_id, event_type, event_version,
    payload, request_id
  ) values (
    p_tenant_id, 'membership', p_membership_id::text, 'membership.role_assigned', 1,
    jsonb_build_object(
      'tenant_id', p_tenant_id,
      'membership_id', p_membership_id,
      'role_id', p_role_id,
      'assigned_by', v_user.user_id
    ),
    coalesce(p_request_id, gen_random_uuid())
  );

  v_result := jsonb_build_object(
    'tenant_id', p_tenant_id,
    'membership_id', p_membership_id,
    'role_id', p_role_id,
    'assigned_at', clock_timestamp()
  );

  perform set_config('response.status', '200', true);
  return v_result;
end;
$$;
alter function rpc_private.assign_membership_role(uuid,uuid,uuid,text,uuid,uuid) owner to m1_iam_owner;
revoke all on function rpc_private.assign_membership_role(uuid,uuid,uuid,text,uuid,uuid) from public, anon, authenticated;
grant execute on function rpc_private.assign_membership_role(uuid,uuid,uuid,text,uuid,uuid) to authenticated;
-- 6. rpc_private.revoke_membership_role
create or replace function rpc_private.revoke_membership_role(
  p_tenant_id uuid,
  p_membership_id uuid,
  p_role_id uuid,
  p_idempotency_key text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer volatile set search_path=''
as $$
declare
  v_user record;
  v_caller_membership_id uuid;
  v_caller_is_owner boolean;
  v_target_role record;
  v_remaining_owners integer;
  v_target_membership record;
  v_result jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  if p_tenant_id is null or p_membership_id is null or p_role_id is null then
    raise exception 'tenant_id, membership_id, and role_id are required' using errcode = '22023';
  end if;

  v_caller_membership_id := security.active_membership_id(p_tenant_id);
  if v_caller_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'roles.manage') then
    raise exception 'forbidden: caller lacks roles.manage permission' using errcode = '42501';
  end if;

  select * into v_target_role
  from iam.roles
  where tenant_id = p_tenant_id and id = p_role_id;

  if v_target_role.id is null then
    raise exception 'target role not found' using errcode = 'P0002';
  end if;

  -- Concurrency serialization on the tenant's owner role row
  perform 1 from iam.roles
  where tenant_id = p_tenant_id and is_owner_role = true and state = 'active'
  for update;

  -- Owner role revocation check
  if v_target_role.is_owner_role = true then
    select exists (
      select 1 from iam.membership_roles mr
      join iam.roles r on (r.tenant_id, r.id) = (mr.tenant_id, mr.role_id)
      where mr.tenant_id = p_tenant_id
        and mr.membership_id = v_caller_membership_id
        and r.is_owner_role = true
        and r.state = 'active'
    ) into v_caller_is_owner;

    if not v_caller_is_owner then
      raise exception 'forbidden: non-owner administrator cannot revoke owner role' using errcode = '42501';
    end if;

    -- Check if target membership is active
    select * into v_target_membership
    from iam.memberships
    where tenant_id = p_tenant_id and id = p_membership_id;

    if v_target_membership.state = 'active' then
      -- Count remaining active owners
      select count(distinct m.id) into v_remaining_owners
      from iam.membership_roles mr
      join iam.roles r on (r.tenant_id, r.id) = (mr.tenant_id, mr.role_id)
      join iam.memberships m on (m.tenant_id, m.id) = (mr.tenant_id, mr.membership_id)
      where mr.tenant_id = p_tenant_id
        and r.is_owner_role = true
        and r.state = 'active'
        and m.state = 'active'
        and m.id != p_membership_id;

      if v_remaining_owners = 0 then
        raise exception 'cannot revoke owner role from the last active owner of the tenant' using errcode = '23505';
      end if;
    end if;
  end if;

  -- Delete role assignment
  delete from iam.membership_roles
  where tenant_id = p_tenant_id and membership_id = p_membership_id and role_id = p_role_id;

  if not found then
    raise exception 'role assignment not found' using errcode = 'P0002';
  end if;

  -- Audit event
  insert into operations.audit_events (
    tenant_id, scope, actor_user_id, actor_membership_id, request_id,
    correlation_id, action, target_type, target_id, outcome, details
  ) values (
    p_tenant_id, 'tenant', v_user.user_id, v_caller_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'membership.role_revoked', 'membership_role', p_membership_id::text, 'succeeded',
    jsonb_build_object('role_id', p_role_id)
  );

  -- Outbox event
  insert into operations.outbox_events (
    tenant_id, aggregate_type, aggregate_id, event_type, event_version,
    payload, request_id
  ) values (
    p_tenant_id, 'membership', p_membership_id::text, 'membership.role_revoked', 1,
    jsonb_build_object(
      'tenant_id', p_tenant_id,
      'membership_id', p_membership_id,
      'role_id', p_role_id,
      'revoked_by', v_user.user_id
    ),
    coalesce(p_request_id, gen_random_uuid())
  );

  v_result := jsonb_build_object(
    'tenant_id', p_tenant_id,
    'membership_id', p_membership_id,
    'role_id', p_role_id,
    'revoked_at', clock_timestamp()
  );

  perform set_config('response.status', '200', true);
  return v_result;
end;
$$;
alter function rpc_private.revoke_membership_role(uuid,uuid,uuid,text,uuid,uuid) owner to m1_iam_owner;
revoke all on function rpc_private.revoke_membership_role(uuid,uuid,uuid,text,uuid,uuid) from public, anon, authenticated;
grant execute on function rpc_private.revoke_membership_role(uuid,uuid,uuid,text,uuid,uuid) to authenticated;
-- 7. rpc_private.list_invitations (Read RPC)
create or replace function rpc_private.list_invitations(p_tenant_id uuid)
returns table(
  id uuid,
  email text,
  role_id uuid,
  role_name text,
  state text,
  expires_at timestamptz,
  invited_at timestamptz,
  invited_by uuid,
  resend_count integer
)
language sql security definer stable set search_path=''
as $$
  select
    i.id,
    i.email::text,
    i.role_id,
    r.name::text,
    i.state,
    i.expires_at,
    i.invited_at,
    i.invited_by,
    i.resend_count
  from iam.invitations i
  join iam.roles r on (r.tenant_id, r.id) = (i.tenant_id, i.role_id)
  where i.tenant_id = p_tenant_id
    and (
      security.has_permission(p_tenant_id, 'memberships.read') or
      security.has_permission(p_tenant_id, 'memberships.manage')
    )
  order by i.created_at desc;
$$;
alter function rpc_private.list_invitations(uuid) owner to m1_iam_owner;
revoke all on function rpc_private.list_invitations(uuid) from public, anon, authenticated;
grant execute on function rpc_private.list_invitations(uuid) to authenticated;
-- 8. rpc_private.list_members (Read RPC)
create or replace function rpc_private.list_members(p_tenant_id uuid)
returns table(
  membership_id uuid,
  user_id uuid,
  email text,
  state text,
  joined_at timestamptz,
  roles jsonb
)
language sql security definer stable set search_path=''
as $$
  select
    m.id,
    m.user_id,
    ir.email::text,
    m.state,
    m.joined_at,
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'role_id', r.id,
            'name', r.name::text,
            'is_owner_role', r.is_owner_role
          ) order by r.name
        )
        from iam.membership_roles mr
        join iam.roles r on (r.tenant_id, r.id) = (mr.tenant_id, mr.role_id)
        where mr.tenant_id = m.tenant_id and mr.membership_id = m.id and r.state = 'active'
      ),
      '[]'::jsonb
    ) as roles
  from iam.memberships m
  join iam.identity_refs ir on ir.user_id = m.user_id
  where m.tenant_id = p_tenant_id
    and (
      security.has_permission(p_tenant_id, 'memberships.read') or
      security.has_permission(p_tenant_id, 'memberships.manage')
    )
  order by m.joined_at asc;
$$;
alter function rpc_private.list_members(uuid) owner to m1_iam_owner;
revoke all on function rpc_private.list_members(uuid) from public, anon, authenticated;
grant execute on function rpc_private.list_members(uuid) to authenticated;
-- 9. Public Invoker Wrappers (SECURITY INVOKER, owned by postgres)
create or replace function public.m1_create_invitation(
  p_tenant_id uuid,
  p_email text,
  p_role_id uuid,
  p_resend boolean default false,
  p_idempotency_key text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language sql security invoker volatile set search_path=''
as $$
  select rpc_private.create_invitation(
    p_tenant_id, p_email, p_role_id, p_resend, p_idempotency_key, p_request_id, p_correlation_id
  );
$$;
create or replace function public.m1_revoke_invitation(
  p_tenant_id uuid,
  p_invitation_id uuid,
  p_reason text default null,
  p_idempotency_key text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language sql security invoker volatile set search_path=''
as $$
  select rpc_private.revoke_invitation(
    p_tenant_id, p_invitation_id, p_reason, p_idempotency_key, p_request_id, p_correlation_id
  );
$$;
create or replace function public.m1_accept_invitation(
  p_raw_token text,
  p_idempotency_key text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language sql security invoker volatile set search_path=''
as $$
  select rpc_private.accept_invitation(
    p_raw_token, p_idempotency_key, p_request_id, p_correlation_id
  );
$$;
create or replace function public.m1_set_membership_state(
  p_tenant_id uuid,
  p_membership_id uuid,
  p_new_state text,
  p_reason text default null,
  p_idempotency_key text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language sql security invoker volatile set search_path=''
as $$
  select rpc_private.set_membership_state(
    p_tenant_id, p_membership_id, p_new_state, p_reason, p_idempotency_key, p_request_id, p_correlation_id
  );
$$;
create or replace function public.m1_assign_membership_role(
  p_tenant_id uuid,
  p_membership_id uuid,
  p_role_id uuid,
  p_idempotency_key text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language sql security invoker volatile set search_path=''
as $$
  select rpc_private.assign_membership_role(
    p_tenant_id, p_membership_id, p_role_id, p_idempotency_key, p_request_id, p_correlation_id
  );
$$;
create or replace function public.m1_revoke_membership_role(
  p_tenant_id uuid,
  p_membership_id uuid,
  p_role_id uuid,
  p_idempotency_key text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language sql security invoker volatile set search_path=''
as $$
  select rpc_private.revoke_membership_role(
    p_tenant_id, p_membership_id, p_role_id, p_idempotency_key, p_request_id, p_correlation_id
  );
$$;
create or replace function public.m1_list_invitations(p_tenant_id uuid)
returns table(
  id uuid,
  email text,
  role_id uuid,
  role_name text,
  state text,
  expires_at timestamptz,
  invited_at timestamptz,
  invited_by uuid,
  resend_count integer
)
language sql security invoker stable set search_path=''
as $$
  select * from rpc_private.list_invitations(p_tenant_id);
$$;
create or replace function public.m1_list_members(p_tenant_id uuid)
returns table(
  membership_id uuid,
  user_id uuid,
  email text,
  state text,
  joined_at timestamptz,
  roles jsonb
)
language sql security invoker stable set search_path=''
as $$
  select * from rpc_private.list_members(p_tenant_id);
$$;
-- Revoke and grant on public wrappers
revoke all on function public.m1_create_invitation(uuid,text,uuid,boolean,text,uuid,uuid) from public, anon;
grant execute on function public.m1_create_invitation(uuid,text,uuid,boolean,text,uuid,uuid) to authenticated;
revoke all on function public.m1_revoke_invitation(uuid,uuid,text,text,uuid,uuid) from public, anon;
grant execute on function public.m1_revoke_invitation(uuid,uuid,text,text,uuid,uuid) to authenticated;
revoke all on function public.m1_accept_invitation(text,text,uuid,uuid) from public, anon;
grant execute on function public.m1_accept_invitation(text,text,uuid,uuid) to authenticated;
revoke all on function public.m1_set_membership_state(uuid,uuid,text,text,text,uuid,uuid) from public, anon;
grant execute on function public.m1_set_membership_state(uuid,uuid,text,text,text,uuid,uuid) to authenticated;
revoke all on function public.m1_assign_membership_role(uuid,uuid,uuid,text,uuid,uuid) from public, anon;
grant execute on function public.m1_assign_membership_role(uuid,uuid,uuid,text,uuid,uuid) to authenticated;
revoke all on function public.m1_revoke_membership_role(uuid,uuid,uuid,text,uuid,uuid) from public, anon;
grant execute on function public.m1_revoke_membership_role(uuid,uuid,uuid,text,uuid,uuid) to authenticated;
revoke all on function public.m1_list_invitations(uuid) from public, anon;
grant execute on function public.m1_list_invitations(uuid) to authenticated;
revoke all on function public.m1_list_members(uuid) from public, anon;
grant execute on function public.m1_list_members(uuid) to authenticated;
-- Revoke temporary role memberships from postgres
revoke m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner from postgres;
