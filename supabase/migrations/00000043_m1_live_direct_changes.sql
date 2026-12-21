-- Changes that were made directly on the live database after 00000042 and
-- never recorded in its migration history. Captured from the live catalog on
-- 2026-12-21 so that a rebuild ends in the same state.

grant m1_security_owner, m1_iam_owner, m1_platform_owner, m1_config_owner to postgres;

grant usage on schema security to m1_config_owner;

drop policy if exists config_owner_identity_refs on iam.identity_refs;
create policy config_owner_identity_refs on iam.identity_refs
  to m1_config_owner using (true) with check (true);
drop policy if exists platform_owner_module_definitions on platform.module_definitions;
create policy platform_owner_module_definitions on platform.module_definitions
  to m1_platform_owner using (true) with check (true);
drop policy if exists platform_owner_module_dependencies on platform.module_dependencies;
create policy platform_owner_module_dependencies on platform.module_dependencies
  to m1_platform_owner using (true) with check (true);

CREATE OR REPLACE FUNCTION rpc_private.get_effective_configuration(p_tenant_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid;
  v_membership_id uuid;
  v_has_manage boolean := false;
  v_head record;
  v_settings jsonb;
begin
  v_uid := security.gateway_uid();
  if v_uid is null then
    perform set_config('response.status', '401', true);
    raise exception 'authentication required' using errcode = '42501';
  end if;

  if p_tenant_id is null then
    raise exception 'tenant_id is required' using errcode = '22023';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'settings.read') then
    raise exception 'forbidden: caller lacks settings.read permission' using errcode = '42501';
  end if;

  v_has_manage := security.has_permission(p_tenant_id, 'settings.manage');

  -- Get current published head
  select sh.current_version_id, sv.version_number, sv.content_hash, sv.published_at
  into v_head
  from tenant_config.setting_heads sh
  join tenant_config.setting_versions sv
    on sv.id = sh.current_version_id and sv.tenant_id = p_tenant_id
  where sh.tenant_id = p_tenant_id;

  select jsonb_object_agg(
    sd.key,
    jsonb_build_object(
      'key', sd.key,
      'domain', sd.domain,
      'data_type', sd.data_type,
      'is_sensitive', sd.is_sensitive,
      'is_default', (sv_val.setting_key is null),
      'value', case
        when sd.is_sensitive and not v_has_manage then to_jsonb('[REDACTED]'::text)
        when sv_val.setting_key is not null then
          case sd.data_type
            when 'boolean' then to_jsonb(sv_val.value_boolean)
            when 'integer' then to_jsonb(sv_val.value_integer)
            when 'numeric' then to_jsonb(sv_val.value_numeric)
            when 'text' then to_jsonb(sv_val.value_text)
            when 'enum' then to_jsonb(sv_val.value_enum)
            when 'string_array' then to_jsonb(sv_val.value_string_array)
          end
        else
          case sd.data_type
            when 'boolean' then to_jsonb(sd.default_boolean)
            when 'integer' then to_jsonb(sd.default_integer)
            when 'numeric' then to_jsonb(sd.default_numeric)
            when 'text' then to_jsonb(sd.default_text)
            when 'enum' then to_jsonb(sd.default_enum)
            when 'string_array' then to_jsonb(sd.default_string_array)
          end
      end
    )
  )
  into v_settings
  from tenant_config.setting_definitions sd
  left join tenant_config.setting_values sv_val
    on sv_val.setting_key = sd.key
   and sv_val.setting_version_id = v_head.current_version_id
   and sv_val.tenant_id = p_tenant_id
  where sd.state = 'active';

  return jsonb_build_object(
    'tenant_id', p_tenant_id,
    'current_version_id', v_head.current_version_id,
    'version_number', coalesce(v_head.version_number, 0),
    'content_hash', encode(v_head.content_hash, 'hex'),
    'published_at', v_head.published_at,
    'settings', coalesce(v_settings, '{}'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION rpc_private.list_setting_definitions(p_tenant_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid;
  v_has_manage boolean := false;
  v_defs jsonb;
begin
  v_uid := security.gateway_uid();
  if v_uid is null then
    perform set_config('response.status', '401', true);
    raise exception 'authentication required' using errcode = '42501';
  end if;

  if p_tenant_id is not null then
    if security.active_membership_id(p_tenant_id) is null then
      raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
    end if;
    if not security.has_permission(p_tenant_id, 'settings.read') then
      raise exception 'forbidden: caller lacks settings.read permission' using errcode = '42501';
    end if;
    v_has_manage := security.has_permission(p_tenant_id, 'settings.manage');
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'key', sd.key,
      'domain', sd.domain,
      'description', sd.description,
      'data_type', sd.data_type,
      'allowed_scopes', sd.allowed_scopes,
      'is_sensitive', sd.is_sensitive,
      'enum_values', sd.enum_values,
      'numeric_min', sd.numeric_min,
      'numeric_max', sd.numeric_max,
      'integer_min', sd.integer_min,
      'integer_max', sd.integer_max,
      'default_value', case
        when sd.is_sensitive and not v_has_manage then to_jsonb('[REDACTED]'::text)
        when sd.data_type = 'boolean' then to_jsonb(sd.default_boolean)
        when sd.data_type = 'integer' then to_jsonb(sd.default_integer)
        when sd.data_type = 'numeric' then to_jsonb(sd.default_numeric)
        when sd.data_type = 'text' then to_jsonb(sd.default_text)
        when sd.data_type = 'enum' then to_jsonb(sd.default_enum)
        when sd.data_type = 'string_array' then to_jsonb(sd.default_string_array)
      end
    ) order by sd.domain, sd.key
  ), '[]'::jsonb)
  into v_defs
  from tenant_config.setting_definitions sd
  where sd.state = 'active';

  return jsonb_build_object(
    'definitions', v_defs,
    'count', jsonb_array_length(v_defs)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION rpc_private.publish_setting_version(p_tenant_id uuid, p_version_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user record;
  v_membership_id uuid;
  v_version record;
  v_head record;
  v_raw_canonical text := '';
  v_row record;
  v_hash bytea;
  v_audit_id uuid;
  v_request_id uuid;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  if p_tenant_id is null or p_version_id is null then
    raise exception 'tenant_id and version_id are required' using errcode = '22023';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'settings.manage') then
    raise exception 'forbidden: caller lacks settings.manage permission' using errcode = '42501';
  end if;

  -- Transaction-scoped advisory lock to serialize publishing within the tenant
  perform pg_advisory_xact_lock(
    hashtext('tenant_config_publish'),
    hashtext(p_tenant_id::text)
  );

  -- Inspect version
  select * into v_version from tenant_config.setting_versions
  where id = p_version_id and tenant_id = p_tenant_id
  for update;

  if v_version.id is null then
    raise exception 'setting version % not found in this tenant', p_version_id using errcode = '22023';
  end if;

  if v_version.state != 'draft' then
    perform set_config('response.status', '409', true);
    raise exception 'version % is not a draft (current state: %)', p_version_id, v_version.state using errcode = '23505';
  end if;

  -- Inspect current head pointer and detect publishing divergence
  select * into v_head from tenant_config.setting_heads
  where tenant_id = p_tenant_id
  for update;

  if v_head.current_version_id is not null and v_version.base_version_id is not null then
    if v_head.current_version_id != v_version.base_version_id then
      perform set_config('response.status', '409', true);
      raise exception 'conflict: draft version % is stale (head has advanced past base version %)', p_version_id, v_version.base_version_id using errcode = '23505';
    end if;
  end if;

  -- Construct deterministic canonical text for SHA-256 digest
  for v_row in
    select
      sv.setting_key,
      coalesce(sv.value_boolean::text, sv.value_integer::text, sv.value_numeric::text, sv.value_text, sv.value_enum, array_to_string(sv.value_string_array, ','), '') as val
    from tenant_config.setting_values sv
    where sv.setting_version_id = p_version_id and sv.tenant_id = p_tenant_id
    order by sv.setting_key
  loop
    v_raw_canonical := v_raw_canonical || v_row.setting_key || '=' || v_row.val || E'\n';
  end loop;

  v_hash := extensions.digest(v_raw_canonical, 'sha256');

  -- Update version to published
  update tenant_config.setting_versions
  set state = 'published',
      published_at = clock_timestamp(),
      published_by = v_user.user_id,
      content_hash = v_hash,
      lock_version = lock_version + 1
  where id = p_version_id;

  -- Advance head pointer
  insert into tenant_config.setting_heads (
    tenant_id, current_version_id, updated_at, updated_by, version
  ) values (
    p_tenant_id, p_version_id, clock_timestamp(), v_user.user_id, 1
  )
  on conflict (tenant_id) do update set
    current_version_id = excluded.current_version_id,
    updated_at = clock_timestamp(),
    updated_by = excluded.updated_by,
    version = tenant_config.setting_heads.version + 1;

  -- Record audit event
  v_audit_id := gen_random_uuid();
  v_request_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    v_request_id, gen_random_uuid(),
    'configuration.published', 'setting_version', p_version_id::text, 'succeeded',
    jsonb_build_object(
      'version_id', p_version_id,
      'version_number', v_version.version_number,
      'content_hash', encode(v_hash, 'hex')
    )
  );

  -- Record outbox event
  insert into operations.outbox_events (
    tenant_id, aggregate_type, aggregate_id, event_type, event_version, payload, request_id
  ) values (
    p_tenant_id, 'setting_version', p_version_id::text, 'configuration.published', 1,
    jsonb_build_object(
      'tenant_id', p_tenant_id,
      'version_id', p_version_id,
      'version_number', v_version.version_number,
      'content_hash', encode(v_hash, 'hex'),
      'published_at', clock_timestamp(),
      'published_by', v_user.user_id
    ),
    v_request_id
  );

  perform set_config('response.status', '200', true);
  return jsonb_build_object(
    'version_id', p_version_id,
    'version_number', v_version.version_number,
    'state', 'published',
    'content_hash', encode(v_hash, 'hex'),
    'published_at', clock_timestamp()
  );
end;
$function$;

CREATE OR REPLACE FUNCTION rpc_private.set_setting_value(p_tenant_id uuid, p_version_id uuid, p_setting_key text, p_value jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user record;
  v_membership_id uuid;
  v_version record;
  v_def record;
  v_val_bool boolean;
  v_val_int bigint;
  v_val_num numeric(20,6);
  v_val_text text;
  v_val_enum text;
  v_val_arr text[];
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  if p_tenant_id is null or p_version_id is null or p_setting_key is null or p_value is null then
    raise exception 'tenant_id, version_id, setting_key, and value are required' using errcode = '22023';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'settings.manage') then
    raise exception 'forbidden: caller lacks settings.manage permission' using errcode = '42501';
  end if;

  -- Verify draft version
  select * into v_version from tenant_config.setting_versions
  where id = p_version_id and tenant_id = p_tenant_id;

  if v_version.id is null then
    raise exception 'setting version % not found in this tenant', p_version_id using errcode = '22023';
  end if;

  if v_version.state != 'draft' then
    perform set_config('response.status', '409', true);
    raise exception 'cannot edit values: setting version % is % (must be draft)', p_version_id, v_version.state using errcode = '23505';
  end if;

  -- Verify definition
  select * into v_def from tenant_config.setting_definitions
  where key = p_setting_key and state = 'active';

  if v_def.key is null then
    raise exception 'setting definition % not found or retired', p_setting_key using errcode = '22023';
  end if;

  -- Validate and extract typed value based on data_type
  case v_def.data_type
    when 'boolean' then
      if jsonb_typeof(p_value) != 'boolean' then
        perform set_config('response.status', '400', true);
        raise exception 'setting % requires a boolean value, got %', p_setting_key, jsonb_typeof(p_value) using errcode = '22023';
      end if;
      v_val_bool := (p_value)::boolean;

    when 'integer' then
      if jsonb_typeof(p_value) != 'number' or (p_value::text ~ '\.') then
        perform set_config('response.status', '400', true);
        raise exception 'setting % requires an integer value, got %', p_setting_key, p_value using errcode = '22023';
      end if;
      v_val_int := (p_value)::bigint;
      if v_def.integer_min is not null and v_val_int < v_def.integer_min then
        perform set_config('response.status', '400', true);
        raise exception 'setting % must be >= %', p_setting_key, v_def.integer_min using errcode = '22023';
      end if;
      if v_def.integer_max is not null and v_val_int > v_def.integer_max then
        perform set_config('response.status', '400', true);
        raise exception 'setting % must be <= %', p_setting_key, v_def.integer_max using errcode = '22023';
      end if;

    when 'numeric' then
      if jsonb_typeof(p_value) != 'number' then
        perform set_config('response.status', '400', true);
        raise exception 'setting % requires a numeric value, got %', p_setting_key, jsonb_typeof(p_value) using errcode = '22023';
      end if;
      v_val_num := (p_value)::numeric(20,6);
      if v_def.numeric_min is not null and v_val_num < v_def.numeric_min then
        perform set_config('response.status', '400', true);
        raise exception 'setting % must be >= %', p_setting_key, v_def.numeric_min using errcode = '22023';
      end if;
      if v_def.numeric_max is not null and v_val_num > v_def.numeric_max then
        perform set_config('response.status', '400', true);
        raise exception 'setting % must be <= %', p_setting_key, v_def.numeric_max using errcode = '22023';
      end if;

    when 'text' then
      if jsonb_typeof(p_value) != 'string' then
        perform set_config('response.status', '400', true);
        raise exception 'setting % requires a string value, got %', p_setting_key, jsonb_typeof(p_value) using errcode = '22023';
      end if;
      v_val_text := p_value #>> '{}';
      if v_def.text_max_length is not null and char_length(v_val_text) > v_def.text_max_length then
        perform set_config('response.status', '400', true);
        raise exception 'setting % exceeds max length of %', p_setting_key, v_def.text_max_length using errcode = '22023';
      end if;
      if v_def.text_pattern is not null and not (v_val_text ~ v_def.text_pattern) then
        perform set_config('response.status', '400', true);
        raise exception 'setting % value does not match pattern %', p_setting_key, v_def.text_pattern using errcode = '22023';
      end if;

    when 'enum' then
      if jsonb_typeof(p_value) != 'string' then
        perform set_config('response.status', '400', true);
        raise exception 'setting % requires an enum string, got %', p_setting_key, jsonb_typeof(p_value) using errcode = '22023';
      end if;
      v_val_enum := p_value #>> '{}';
      if v_def.enum_values is not null and not (v_val_enum = any(v_def.enum_values)) then
        perform set_config('response.status', '400', true);
        raise exception 'setting % value % is not in allowed enum values', p_setting_key, v_val_enum using errcode = '22023';
      end if;

    when 'string_array' then
      if jsonb_typeof(p_value) != 'array' then
        perform set_config('response.status', '400', true);
        raise exception 'setting % requires an array of strings, got %', p_setting_key, jsonb_typeof(p_value) using errcode = '22023';
      end if;
      select array_agg(elem #>> '{}') into v_val_arr
      from jsonb_array_elements(p_value) as elem;
  end case;

  -- Upsert setting value into draft
  insert into tenant_config.setting_values (
    tenant_id, setting_version_id, setting_key,
    value_boolean, value_integer, value_numeric, value_text, value_enum, value_string_array,
    created_by
  ) values (
    p_tenant_id, p_version_id, p_setting_key,
    v_val_bool, v_val_int, v_val_num, v_val_text, v_val_enum, v_val_arr,
    v_user.user_id
  )
  on conflict (tenant_id, setting_version_id, setting_key) do update set
    value_boolean = excluded.value_boolean,
    value_integer = excluded.value_integer,
    value_numeric = excluded.value_numeric,
    value_text = excluded.value_text,
    value_enum = excluded.value_enum,
    value_string_array = excluded.value_string_array;

  perform set_config('response.status', '200', true);
  return jsonb_build_object(
    'setting_key', p_setting_key,
    'version_id', p_version_id,
    'status', 'staged'
  );
end;
$function$;

grant execute on function rpc_private.abandon_setting_version(uuid,uuid) to authenticated;
grant execute on function rpc_private.activate_module(uuid,text,text,uuid,uuid) to authenticated;
grant execute on function rpc_private.create_setting_version_draft(uuid,text,uuid) to authenticated;
grant execute on function rpc_private.deactivate_module(uuid,text,text,text,uuid,uuid) to authenticated;
grant execute on function rpc_private.get_effective_configuration(uuid) to authenticated;
grant execute on function rpc_private.grant_tenant_entitlement(uuid,text,text,timestamptz,integer,integer) to authenticated;
grant execute on function rpc_private.list_modules(uuid) to authenticated;
grant execute on function rpc_private.list_setting_definitions(uuid) to authenticated;
grant execute on function rpc_private.list_setting_versions(uuid) to authenticated;
grant execute on function rpc_private.publish_setting_version(uuid,uuid) to authenticated;
grant execute on function rpc_private.set_setting_value(uuid,uuid,text,jsonb) to authenticated;

-- Live, postgres keeps ordinary membership of m1_security_owner only.
revoke m1_iam_owner, m1_platform_owner, m1_operations_owner, m1_config_owner,
  m2_projects_owner, m2_procurement_owner, m2_inventory_owner,
  m2_equipment_owner, m2_workforce_owner, m2_finance_owner from postgres;
