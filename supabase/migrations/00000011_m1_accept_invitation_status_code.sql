-- Exported unchanged from the live migration history: 202610150011 m1_accept_invitation_status_code.
-- M1-003 Remediation: Return HTTP 404 for missing/invalid invitation token in rpc_private.accept_invitation
grant m1_iam_owner to postgres;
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
    perform set_config('response.status', '404', true);
    return jsonb_build_object('code', 'P0002', 'message', 'invitation token not found or invalid');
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

  -- Upsert identity_ref with correct column last_synced_at
  insert into iam.identity_refs (user_id, email, email_verified_at, identity_state)
  values (v_user.user_id, lower(btrim(v_user.email)), v_user.email_verified_at, 'active')
  on conflict (user_id) do update set
    email = lower(btrim(excluded.email)),
    email_verified_at = excluded.email_verified_at,
    identity_state = 'active',
    last_synced_at = clock_timestamp();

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
revoke m1_iam_owner from postgres;
