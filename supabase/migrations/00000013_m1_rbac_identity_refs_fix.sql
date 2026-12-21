-- Exported unchanged from the live migration history: 202610150013 m1_rbac_identity_refs_fix.
-- M1-004 Remediation: Fix caller identity synchronization in RBAC management RPCs
-- Corrects 23502 not-null constraint on iam.identity_refs.email_verified_at
-- Corrects 23502 not-null constraint on iam.role_permissions.created_by
grant m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner to postgres;
-- 1. rpc_private.create_role
create or replace function rpc_private.create_role(
  p_tenant_id uuid,
  p_name text,
  p_description text default null,
  p_permission_keys text[] default array[]::text[],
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
  v_name text;
  v_perm text;
  v_fingerprint bytea;
  v_existing_idem record;
  v_role_id uuid;
  v_role record;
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

  if p_name is null or char_length(btrim(p_name)) < 2 or char_length(btrim(p_name)) > 80 then
    raise exception 'role name must be between 2 and 80 characters' using errcode = '22023';
  end if;

  v_name := btrim(p_name);
  if lower(v_name) = 'owner' then
    raise exception 'role name "Owner" is reserved for tenant ownership' using errcode = '23505';
  end if;

  -- 3. Tenant membership and permission check
  v_caller_membership_id := security.active_membership_id(p_tenant_id);
  if v_caller_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'roles.manage') then
    raise exception 'forbidden: caller lacks roles.manage permission' using errcode = '42501';
  end if;

  -- 4. Check if caller is active owner
  select exists (
    select 1 from iam.membership_roles mr
    join iam.roles r on (r.tenant_id, r.id) = (mr.tenant_id, mr.role_id)
    where mr.tenant_id = p_tenant_id
      and mr.membership_id = v_caller_membership_id
      and r.is_owner_role = true
      and r.state = 'active'
  ) into v_caller_is_owner;

  -- 5. Permission escalation prevention: validate each permission key
  if p_permission_keys is not null and array_length(p_permission_keys, 1) > 0 then
    for v_perm in select distinct unnest(p_permission_keys) loop
      if not exists (
        select 1 from iam.permissions
        where key = v_perm and assignable_to_tenant_roles = true
      ) then
        raise exception 'invalid or non-assignable permission key: %', v_perm using errcode = '22023';
      end if;

      if not v_caller_is_owner and not security.has_permission(p_tenant_id, v_perm) then
        raise exception 'forbidden: caller cannot grant permission they do not possess: %', v_perm using errcode = '42501';
      end if;
    end loop;
  end if;

  -- 6. Idempotency handling
  if p_idempotency_key is not null and char_length(btrim(p_idempotency_key)) > 0 then
    v_fingerprint := extensions.digest(
      p_tenant_id::text || '|' || lower(v_name) || '|' || coalesce(array_to_string(p_permission_keys, ','), ''),
      'sha256'
    );

    select * into v_existing_idem from operations.idempotency_records
    where scope = 'tenant'
      and actor_user_id = v_user.user_id
      and operation_key = 'role.create'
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
        'tenant', v_user.user_id, 'role.create', p_idempotency_key, v_fingerprint,
        'in_progress', clock_timestamp() + interval '30 seconds', clock_timestamp() + interval '24 hours', p_tenant_id
      );
    end if;
  end if;

  -- 7. Row lock on tenant owner role to serialize role creation within the tenant
  perform 1 from iam.roles
  where tenant_id = p_tenant_id and is_owner_role = true and state = 'active'
  for update;

  -- 8. Duplicate active role name check
  if exists (
    select 1 from iam.roles
    where tenant_id = p_tenant_id and lower(name::text) = lower(v_name) and state = 'active'
  ) then
    raise exception 'a role with this name already exists in this tenant' using errcode = '23505';
  end if;

  -- 9. Ensure caller identity_refs with full canonical columns
  insert into iam.identity_refs (user_id, email, email_verified_at, identity_state)
  values (v_user.user_id, lower(btrim(v_user.email)), v_user.email_verified_at, 'active')
  on conflict (user_id) do update set
    email = lower(btrim(excluded.email)),
    email_verified_at = excluded.email_verified_at,
    identity_state = 'active',
    last_synced_at = statement_timestamp();

  -- 10. Insert role
  v_role_id := gen_random_uuid();
  insert into iam.roles (
    id, tenant_id, name, description, is_owner_role, is_system_managed, state, created_by, updated_by
  ) values (
    v_role_id, p_tenant_id, v_name::extensions.citext, p_description, false, false, 'active', v_user.user_id, v_user.user_id
  ) returning * into v_role;

  -- 11. Insert role permissions with created_by populated
  if p_permission_keys is not null and array_length(p_permission_keys, 1) > 0 then
    insert into iam.role_permissions (tenant_id, role_id, permission_key, created_by)
    select p_tenant_id, v_role_id, k.key, v_user.user_id
    from (select distinct unnest(p_permission_keys) as key) k
    on conflict do nothing;
  end if;

  -- 12. Write audit event
  insert into operations.audit_events (
    tenant_id, scope, actor_user_id, actor_membership_id, request_id,
    correlation_id, action, target_type, target_id, outcome, details
  ) values (
    p_tenant_id, 'tenant', v_user.user_id, v_caller_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'role.created', 'role', v_role_id::text, 'succeeded',
    jsonb_build_object('name', v_name, 'permissions', to_jsonb(coalesce(p_permission_keys, array[]::text[])))
  );

  v_result := jsonb_build_object(
    'role_id', v_role.id,
    'name', v_role.name::text,
    'description', v_role.description,
    'is_owner_role', v_role.is_owner_role,
    'is_system_managed', v_role.is_system_managed,
    'state', v_role.state,
    'permissions', coalesce((
      select jsonb_agg(rp.permission_key order by rp.permission_key)
      from iam.role_permissions rp
      where rp.tenant_id = p_tenant_id and rp.role_id = v_role.id
    ), '[]'::jsonb)
  );

  -- 13. Complete idempotency record
  if p_idempotency_key is not null and char_length(btrim(p_idempotency_key)) > 0 then
    update operations.idempotency_records
    set state = 'completed',
        response_status = 201,
        response_body = v_result,
        updated_at = clock_timestamp()
    where scope = 'tenant'
      and actor_user_id = v_user.user_id
      and operation_key = 'role.create'
      and idempotency_key = p_idempotency_key;
  end if;

  perform set_config('response.status', '201', true);
  return v_result;
end;
$$;
alter function rpc_private.create_role(uuid,text,text,text[],text,uuid,uuid) owner to m1_iam_owner;
revoke all on function rpc_private.create_role(uuid,text,text,text[],text,uuid,uuid) from public, anon, authenticated;
grant execute on function rpc_private.create_role(uuid,text,text,text[],text,uuid,uuid) to authenticated;
-- 2. rpc_private.update_role
create or replace function rpc_private.update_role(
  p_tenant_id uuid,
  p_role_id uuid,
  p_name text,
  p_description text default null,
  p_idempotency_key text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer volatile set search_path=''
as $$
declare
  v_user record;
  v_caller_membership_id uuid;
  v_target_role record;
  v_name text;
  v_fingerprint bytea;
  v_existing_idem record;
  v_result jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  if p_tenant_id is null or p_role_id is null then
    raise exception 'tenant_id and role_id are required' using errcode = '22023';
  end if;

  if p_name is null or char_length(btrim(p_name)) < 2 or char_length(btrim(p_name)) > 80 then
    raise exception 'role name must be between 2 and 80 characters' using errcode = '22023';
  end if;

  v_name := btrim(p_name);
  if lower(v_name) = 'owner' then
    raise exception 'role name "Owner" is reserved for tenant ownership' using errcode = '23505';
  end if;

  v_caller_membership_id := security.active_membership_id(p_tenant_id);
  if v_caller_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'roles.manage') then
    raise exception 'forbidden: caller lacks roles.manage permission' using errcode = '42501';
  end if;

  -- Lock target role row FOR UPDATE
  select * into v_target_role
  from iam.roles
  where tenant_id = p_tenant_id and id = p_role_id
  for update;

  if v_target_role.id is null or v_target_role.state != 'active' then
    perform set_config('response.status', '404', true);
    return jsonb_build_object('code', 'P0002', 'message', 'role not found or not active in this tenant');
  end if;

  if v_target_role.is_owner_role = true then
    raise exception 'cannot rename tenant owner role' using errcode = '42501';
  end if;

  if v_target_role.is_system_managed = true then
    raise exception 'cannot rename system-managed role' using errcode = '42501';
  end if;

  -- Check if another active role in tenant already uses this name
  if exists (
    select 1 from iam.roles
    where tenant_id = p_tenant_id
      and lower(name::text) = lower(v_name)
      and id != p_role_id
      and state = 'active'
  ) then
    raise exception 'a role with this name already exists in this tenant' using errcode = '23505';
  end if;

  -- Idempotency
  if p_idempotency_key is not null and char_length(btrim(p_idempotency_key)) > 0 then
    v_fingerprint := extensions.digest(
      p_tenant_id::text || '|' || p_role_id::text || '|' || lower(v_name) || '|' || coalesce(p_description, ''),
      'sha256'
    );

    select * into v_existing_idem from operations.idempotency_records
    where scope = 'tenant'
      and actor_user_id = v_user.user_id
      and operation_key = 'role.update'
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
        'tenant', v_user.user_id, 'role.update', p_idempotency_key, v_fingerprint,
        'in_progress', clock_timestamp() + interval '30 seconds', clock_timestamp() + interval '24 hours', p_tenant_id
      );
    end if;
  end if;

  -- Ensure caller identity_refs with full canonical columns
  insert into iam.identity_refs (user_id, email, email_verified_at, identity_state)
  values (v_user.user_id, lower(btrim(v_user.email)), v_user.email_verified_at, 'active')
  on conflict (user_id) do update set
    email = lower(btrim(excluded.email)),
    email_verified_at = excluded.email_verified_at,
    identity_state = 'active',
    last_synced_at = statement_timestamp();

  -- Update role
  update iam.roles
  set name = v_name::extensions.citext,
      description = coalesce(p_description, description),
      updated_at = clock_timestamp(),
      updated_by = v_user.user_id,
      version = version + 1
  where tenant_id = p_tenant_id and id = p_role_id
  returning * into v_target_role;

  -- Audit event
  insert into operations.audit_events (
    tenant_id, scope, actor_user_id, actor_membership_id, request_id,
    correlation_id, action, target_type, target_id, outcome, details
  ) values (
    p_tenant_id, 'tenant', v_user.user_id, v_caller_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'role.updated', 'role', p_role_id::text, 'succeeded',
    jsonb_build_object('name', v_target_role.name::text, 'description', v_target_role.description, 'version', v_target_role.version)
  );

  v_result := jsonb_build_object(
    'role_id', v_target_role.id,
    'name', v_target_role.name::text,
    'description', v_target_role.description,
    'version', v_target_role.version,
    'updated_at', v_target_role.updated_at
  );

  if p_idempotency_key is not null and char_length(btrim(p_idempotency_key)) > 0 then
    update operations.idempotency_records
    set state = 'completed',
        response_status = 200,
        response_body = v_result,
        updated_at = clock_timestamp()
    where scope = 'tenant'
      and actor_user_id = v_user.user_id
      and operation_key = 'role.update'
      and idempotency_key = p_idempotency_key;
  end if;

  perform set_config('response.status', '200', true);
  return v_result;
end;
$$;
alter function rpc_private.update_role(uuid,uuid,text,text,text,uuid,uuid) owner to m1_iam_owner;
revoke all on function rpc_private.update_role(uuid,uuid,text,text,text,uuid,uuid) from public, anon, authenticated;
grant execute on function rpc_private.update_role(uuid,uuid,text,text,text,uuid,uuid) to authenticated;
-- 3. rpc_private.archive_role
create or replace function rpc_private.archive_role(
  p_tenant_id uuid,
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
  v_target_role record;
  v_has_active_assignments boolean;
  v_has_pending_invitations boolean;
  v_fingerprint bytea;
  v_existing_idem record;
  v_result jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  if p_tenant_id is null or p_role_id is null then
    raise exception 'tenant_id and role_id are required' using errcode = '22023';
  end if;

  v_caller_membership_id := security.active_membership_id(p_tenant_id);
  if v_caller_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'roles.manage') then
    raise exception 'forbidden: caller lacks roles.manage permission' using errcode = '42501';
  end if;

  -- Lock target role row FOR UPDATE (serializes against concurrent assignments and invitations)
  select * into v_target_role
  from iam.roles
  where tenant_id = p_tenant_id and id = p_role_id
  for update;

  if v_target_role.id is null or v_target_role.state != 'active' then
    perform set_config('response.status', '404', true);
    return jsonb_build_object('code', 'P0002', 'message', 'role not found or not active in this tenant');
  end if;

  -- Protection 1: Owner role immunity
  if v_target_role.is_owner_role = true then
    raise exception 'cannot archive tenant owner role' using errcode = '23505';
  end if;

  -- Protection 2: System managed role immunity
  if v_target_role.is_system_managed = true then
    raise exception 'cannot archive system-managed role' using errcode = '42501';
  end if;

  -- Protection 3: Active assignment check
  select exists (
    select 1 from iam.membership_roles mr
    join iam.memberships m on (m.tenant_id, m.id) = (mr.tenant_id, mr.membership_id)
    where mr.tenant_id = p_tenant_id and mr.role_id = p_role_id and m.state = 'active'
  ) into v_has_active_assignments;

  if v_has_active_assignments then
    raise exception 'cannot archive role with active membership assignments' using errcode = '23505';
  end if;

  -- Protection 4: Pending invitations check
  select exists (
    select 1 from iam.invitations i
    where i.tenant_id = p_tenant_id and i.role_id = p_role_id and i.state = 'pending' and i.expires_at > clock_timestamp()
  ) into v_has_pending_invitations;

  if v_has_pending_invitations then
    raise exception 'cannot archive role with pending invitations' using errcode = '23505';
  end if;

  -- Idempotency
  if p_idempotency_key is not null and char_length(btrim(p_idempotency_key)) > 0 then
    v_fingerprint := extensions.digest(
      p_tenant_id::text || '|' || p_role_id::text || '|archive',
      'sha256'
    );

    select * into v_existing_idem from operations.idempotency_records
    where scope = 'tenant'
      and actor_user_id = v_user.user_id
      and operation_key = 'role.archive'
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
        'tenant', v_user.user_id, 'role.archive', p_idempotency_key, v_fingerprint,
        'in_progress', clock_timestamp() + interval '30 seconds', clock_timestamp() + interval '24 hours', p_tenant_id
      );
    end if;
  end if;

  -- Ensure caller identity_refs with full canonical columns
  insert into iam.identity_refs (user_id, email, email_verified_at, identity_state)
  values (v_user.user_id, lower(btrim(v_user.email)), v_user.email_verified_at, 'active')
  on conflict (user_id) do update set
    email = lower(btrim(excluded.email)),
    email_verified_at = excluded.email_verified_at,
    identity_state = 'active',
    last_synced_at = statement_timestamp();

  -- Update role to archived
  update iam.roles
  set state = 'archived',
      updated_at = clock_timestamp(),
      updated_by = v_user.user_id,
      version = version + 1
  where tenant_id = p_tenant_id and id = p_role_id
  returning * into v_target_role;

  -- Write audit event
  insert into operations.audit_events (
    tenant_id, scope, actor_user_id, actor_membership_id, request_id,
    correlation_id, action, target_type, target_id, outcome, details
  ) values (
    p_tenant_id, 'tenant', v_user.user_id, v_caller_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'role.archived', 'role', p_role_id::text, 'succeeded',
    jsonb_build_object('name', v_target_role.name::text)
  );

  v_result := jsonb_build_object(
    'role_id', v_target_role.id,
    'state', v_target_role.state,
    'updated_at', v_target_role.updated_at
  );

  if p_idempotency_key is not null and char_length(btrim(p_idempotency_key)) > 0 then
    update operations.idempotency_records
    set state = 'completed',
        response_status = 200,
        response_body = v_result,
        updated_at = clock_timestamp()
    where scope = 'tenant'
      and actor_user_id = v_user.user_id
      and operation_key = 'role.archive'
      and idempotency_key = p_idempotency_key;
  end if;

  perform set_config('response.status', '200', true);
  return v_result;
end;
$$;
alter function rpc_private.archive_role(uuid,uuid,text,uuid,uuid) owner to m1_iam_owner;
revoke all on function rpc_private.archive_role(uuid,uuid,text,uuid,uuid) from public, anon, authenticated;
grant execute on function rpc_private.archive_role(uuid,uuid,text,uuid,uuid) to authenticated;
-- 4. rpc_private.assign_role_permission
create or replace function rpc_private.assign_role_permission(
  p_tenant_id uuid,
  p_role_id uuid,
  p_permission_key text,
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
  v_fingerprint bytea;
  v_existing_idem record;
  v_result jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  if p_tenant_id is null or p_role_id is null or p_permission_key is null then
    raise exception 'tenant_id, role_id, and permission_key are required' using errcode = '22023';
  end if;

  v_caller_membership_id := security.active_membership_id(p_tenant_id);
  if v_caller_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'roles.manage') then
    raise exception 'forbidden: caller lacks roles.manage permission' using errcode = '42501';
  end if;

  select exists (
    select 1 from iam.membership_roles mr
    join iam.roles r on (r.tenant_id, r.id) = (mr.tenant_id, mr.role_id)
    where mr.tenant_id = p_tenant_id
      and mr.membership_id = v_caller_membership_id
      and r.is_owner_role = true
      and r.state = 'active'
  ) into v_caller_is_owner;

  -- Lock target role row FOR UPDATE
  select * into v_target_role
  from iam.roles
  where tenant_id = p_tenant_id and id = p_role_id
  for update;

  if v_target_role.id is null or v_target_role.state != 'active' then
    perform set_config('response.status', '404', true);
    return jsonb_build_object('code', 'P0002', 'message', 'role not found or not active in this tenant');
  end if;

  -- If target role is Owner role, Owner already has all permissions implicitly
  if v_target_role.is_owner_role = true then
    v_result := jsonb_build_object(
      'role_id', p_role_id,
      'permission_key', p_permission_key,
      'status', 'owner_role_implicit'
    );
    perform set_config('response.status', '200', true);
    return v_result;
  end if;

  -- Validate permission key in catalogue
  if not exists (
    select 1 from iam.permissions
    where key = p_permission_key and assignable_to_tenant_roles = true
  ) then
    raise exception 'invalid or non-assignable permission key: %', p_permission_key using errcode = '22023';
  end if;

  -- Escalation check: non-owner cannot grant permission they do not possess
  if not v_caller_is_owner and not security.has_permission(p_tenant_id, p_permission_key) then
    raise exception 'forbidden: caller cannot grant permission they do not possess: %', p_permission_key using errcode = '42501';
  end if;

  -- Idempotency
  if p_idempotency_key is not null and char_length(btrim(p_idempotency_key)) > 0 then
    v_fingerprint := extensions.digest(
      p_tenant_id::text || '|' || p_role_id::text || '|' || p_permission_key || '|assign',
      'sha256'
    );

    select * into v_existing_idem from operations.idempotency_records
    where scope = 'tenant'
      and actor_user_id = v_user.user_id
      and operation_key = 'role_permission.assign'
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
        'tenant', v_user.user_id, 'role_permission.assign', p_idempotency_key, v_fingerprint,
        'in_progress', clock_timestamp() + interval '30 seconds', clock_timestamp() + interval '24 hours', p_tenant_id
      );
    end if;
  end if;

  -- Ensure caller identity_refs
  insert into iam.identity_refs (user_id, email, email_verified_at, identity_state)
  values (v_user.user_id, lower(btrim(v_user.email)), v_user.email_verified_at, 'active')
  on conflict (user_id) do update set
    email = lower(btrim(excluded.email)),
    email_verified_at = excluded.email_verified_at,
    identity_state = 'active',
    last_synced_at = statement_timestamp();

  -- Insert role permission with created_by populated
  insert into iam.role_permissions (tenant_id, role_id, permission_key, created_by)
  values (p_tenant_id, p_role_id, p_permission_key, v_user.user_id)
  on conflict do nothing;

  -- Update role updated_at/by
  update iam.roles
  set updated_at = clock_timestamp(),
      updated_by = v_user.user_id,
      version = version + 1
  where tenant_id = p_tenant_id and id = p_role_id;

  -- Write audit event
  insert into operations.audit_events (
    tenant_id, scope, actor_user_id, actor_membership_id, request_id,
    correlation_id, action, target_type, target_id, outcome, details
  ) values (
    p_tenant_id, 'tenant', v_user.user_id, v_caller_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'role_permission.assigned', 'role', p_role_id::text, 'succeeded',
    jsonb_build_object('permission_key', p_permission_key)
  );

  v_result := jsonb_build_object(
    'role_id', p_role_id,
    'permission_key', p_permission_key,
    'status', 'assigned'
  );

  if p_idempotency_key is not null and char_length(btrim(p_idempotency_key)) > 0 then
    update operations.idempotency_records
    set state = 'completed',
        response_status = 200,
        response_body = v_result,
        updated_at = clock_timestamp()
    where scope = 'tenant'
      and actor_user_id = v_user.user_id
      and operation_key = 'role_permission.assign'
      and idempotency_key = p_idempotency_key;
  end if;

  perform set_config('response.status', '200', true);
  return v_result;
end;
$$;
alter function rpc_private.assign_role_permission(uuid,uuid,text,text,uuid,uuid) owner to m1_iam_owner;
revoke all on function rpc_private.assign_role_permission(uuid,uuid,text,text,uuid,uuid) from public, anon, authenticated;
grant execute on function rpc_private.assign_role_permission(uuid,uuid,text,text,uuid,uuid) to authenticated;
-- 5. rpc_private.revoke_role_permission
create or replace function rpc_private.revoke_role_permission(
  p_tenant_id uuid,
  p_role_id uuid,
  p_permission_key text,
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
  v_fingerprint bytea;
  v_existing_idem record;
  v_result jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  if p_tenant_id is null or p_role_id is null or p_permission_key is null then
    raise exception 'tenant_id, role_id, and permission_key are required' using errcode = '22023';
  end if;

  v_caller_membership_id := security.active_membership_id(p_tenant_id);
  if v_caller_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'roles.manage') then
    raise exception 'forbidden: caller lacks roles.manage permission' using errcode = '42501';
  end if;

  select exists (
    select 1 from iam.membership_roles mr
    join iam.roles r on (r.tenant_id, r.id) = (mr.tenant_id, mr.role_id)
    where mr.tenant_id = p_tenant_id
      and mr.membership_id = v_caller_membership_id
      and r.is_owner_role = true
      and r.state = 'active'
  ) into v_caller_is_owner;

  -- Lock target role row FOR UPDATE
  select * into v_target_role
  from iam.roles
  where tenant_id = p_tenant_id and id = p_role_id
  for update;

  if v_target_role.id is null or v_target_role.state != 'active' then
    perform set_config('response.status', '404', true);
    return jsonb_build_object('code', 'P0002', 'message', 'role not found or not active in this tenant');
  end if;

  -- Owner role protection: cannot revoke core permissions from Owner
  if v_target_role.is_owner_role = true then
    raise exception 'cannot revoke permissions from tenant owner role' using errcode = '23505';
  end if;

  -- System managed role protection: non-owners cannot revoke permissions
  if v_target_role.is_system_managed = true and not v_caller_is_owner then
    raise exception 'cannot revoke permissions from system-managed role' using errcode = '42501';
  end if;

  -- Idempotency
  if p_idempotency_key is not null and char_length(btrim(p_idempotency_key)) > 0 then
    v_fingerprint := extensions.digest(
      p_tenant_id::text || '|' || p_role_id::text || '|' || p_permission_key || '|revoke',
      'sha256'
    );

    select * into v_existing_idem from operations.idempotency_records
    where scope = 'tenant'
      and actor_user_id = v_user.user_id
      and operation_key = 'role_permission.revoke'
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
        'tenant', v_user.user_id, 'role_permission.revoke', p_idempotency_key, v_fingerprint,
        'in_progress', clock_timestamp() + interval '30 seconds', clock_timestamp() + interval '24 hours', p_tenant_id
      );
    end if;
  end if;

  -- Ensure caller identity_refs
  insert into iam.identity_refs (user_id, email, email_verified_at, identity_state)
  values (v_user.user_id, lower(btrim(v_user.email)), v_user.email_verified_at, 'active')
  on conflict (user_id) do update set
    email = lower(btrim(excluded.email)),
    email_verified_at = excluded.email_verified_at,
    identity_state = 'active',
    last_synced_at = statement_timestamp();

  -- Delete role permission
  delete from iam.role_permissions
  where tenant_id = p_tenant_id and role_id = p_role_id and permission_key = p_permission_key;

  -- Update role updated_at/by
  update iam.roles
  set updated_at = clock_timestamp(),
      updated_by = v_user.user_id,
      version = version + 1
  where tenant_id = p_tenant_id and id = p_role_id;

  -- Write audit event
  insert into operations.audit_events (
    tenant_id, scope, actor_user_id, actor_membership_id, request_id,
    correlation_id, action, target_type, target_id, outcome, details
  ) values (
    p_tenant_id, 'tenant', v_user.user_id, v_caller_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'role_permission.revoked', 'role', p_role_id::text, 'succeeded',
    jsonb_build_object('permission_key', p_permission_key)
  );

  v_result := jsonb_build_object(
    'role_id', p_role_id,
    'permission_key', p_permission_key,
    'status', 'revoked'
  );

  if p_idempotency_key is not null and char_length(btrim(p_idempotency_key)) > 0 then
    update operations.idempotency_records
    set state = 'completed',
        response_status = 200,
        response_body = v_result,
        updated_at = clock_timestamp()
    where scope = 'tenant'
      and actor_user_id = v_user.user_id
      and operation_key = 'role_permission.revoke'
      and idempotency_key = p_idempotency_key;
  end if;

  perform set_config('response.status', '200', true);
  return v_result;
end;
$$;
alter function rpc_private.revoke_role_permission(uuid,uuid,text,text,uuid,uuid) owner to m1_iam_owner;
revoke all on function rpc_private.revoke_role_permission(uuid,uuid,text,text,uuid,uuid) from public, anon, authenticated;
grant execute on function rpc_private.revoke_role_permission(uuid,uuid,text,text,uuid,uuid) to authenticated;
-- 6. Clean up temporary role elevation
revoke m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner from postgres;
