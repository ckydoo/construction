-- Exported unchanged from the live migration history: 202610150015 m1_typed_configuration_engine.
-- M1-005: Typed Configuration Engine, Versioned Drafts, and Atomic Publishing
-- Migration 0015: Authorizes typed settings registry, git-like head pointer, and immutability triggers

grant m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner, m1_config_owner to postgres;
-- 1. Table: tenant_config.setting_definitions (Global Settings Registry)
create table if not exists tenant_config.setting_definitions (
  key text primary key,
  domain text not null,
  description text not null,
  data_type text not null check (data_type in ('boolean', 'integer', 'numeric', 'text', 'enum', 'string_array')),
  allowed_scopes text[] not null default array['tenant']::text[],
  default_boolean boolean,
  default_integer bigint,
  default_numeric numeric(20,6),
  default_text text,
  default_enum text,
  default_string_array text[],
  enum_values text[],
  numeric_min numeric(20,6),
  numeric_max numeric(20,6),
  integer_min bigint,
  integer_max bigint,
  text_max_length integer,
  text_pattern text,
  is_sensitive boolean not null default false,
  country_constraint_mode text not null default 'none' check (country_constraint_mode in ('none', 'floor', 'ceiling', 'allowlist')),
  definition_version integer not null default 1,
  state text not null default 'active' check (state in ('active', 'retired')),
  created_at timestamptz not null default clock_timestamp()
);
alter table tenant_config.setting_definitions owner to m1_config_owner;
grant select on tenant_config.setting_definitions to m1_iam_owner, postgres;
alter table tenant_config.setting_definitions enable row level security;
alter table tenant_config.setting_definitions force row level security;
-- 2. Table: tenant_config.setting_versions (Version Snapshots)
create table if not exists tenant_config.setting_versions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  version_number bigint not null check (version_number > 0),
  state text not null check (state in ('draft', 'published', 'abandoned')),
  reason text not null,
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  published_at timestamptz,
  published_by uuid references iam.identity_refs(user_id) on update restrict on delete restrict,
  abandoned_at timestamptz,
  abandoned_by uuid references iam.identity_refs(user_id) on update restrict on delete restrict,
  base_version_id uuid,
  content_hash bytea check (content_hash is null or octet_length(content_hash) = 32),
  lock_version bigint not null default 1,
  unique (tenant_id, version_number),
  unique (tenant_id, id),
  foreign key (tenant_id, base_version_id) references tenant_config.setting_versions(tenant_id, id) on update restrict on delete restrict
);
alter table tenant_config.setting_versions owner to m1_config_owner;
grant select on tenant_config.setting_versions to m1_iam_owner, postgres;
alter table tenant_config.setting_versions enable row level security;
alter table tenant_config.setting_versions force row level security;
-- 3. Table: tenant_config.setting_heads (Active Version Pointer)
create table if not exists tenant_config.setting_heads (
  tenant_id uuid primary key references platform.tenants(id) on update restrict on delete restrict,
  current_version_id uuid,
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  version bigint not null default 1,
  foreign key (tenant_id, current_version_id) references tenant_config.setting_versions(tenant_id, id) on update restrict on delete restrict
);
alter table tenant_config.setting_heads owner to m1_config_owner;
grant select on tenant_config.setting_heads to m1_iam_owner, postgres;
alter table tenant_config.setting_heads enable row level security;
alter table tenant_config.setting_heads force row level security;
-- 4. Table: tenant_config.setting_values (Typed Staged Rows)
create table if not exists tenant_config.setting_values (
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  setting_version_id uuid not null,
  setting_key text not null references tenant_config.setting_definitions(key) on update restrict on delete restrict,
  value_boolean boolean,
  value_integer bigint,
  value_numeric numeric(20,6),
  value_text text,
  value_enum text,
  value_string_array text[],
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  primary key (tenant_id, setting_version_id, setting_key),
  foreign key (tenant_id, setting_version_id) references tenant_config.setting_versions(tenant_id, id) on update restrict on delete restrict
);
alter table tenant_config.setting_values owner to m1_config_owner;
grant select on tenant_config.setting_values to m1_iam_owner, postgres;
alter table tenant_config.setting_values enable row level security;
alter table tenant_config.setting_values force row level security;
-- Revoke all table grants from public, anon, authenticated
revoke all on tenant_config.setting_definitions, tenant_config.setting_versions,
  tenant_config.setting_heads, tenant_config.setting_values from public, anon, authenticated;
-- RLS Policies
create policy setting_definitions_select on tenant_config.setting_definitions
  for select to authenticated using (state = 'active');
create policy setting_versions_select on tenant_config.setting_versions
  for select to authenticated
  using (
    tenant_id in (
      select m.tenant_id from iam.memberships m
      where m.user_id = security.gateway_uid() and m.state = 'active'
    )
  );
create policy setting_heads_select on tenant_config.setting_heads
  for select to authenticated
  using (
    tenant_id in (
      select m.tenant_id from iam.memberships m
      where m.user_id = security.gateway_uid() and m.state = 'active'
    )
  );
create policy setting_values_select on tenant_config.setting_values
  for select to authenticated
  using (
    tenant_id in (
      select m.tenant_id from iam.memberships m
      where m.user_id = security.gateway_uid() and m.state = 'active'
    )
  );
-- 5. Immutability Triggers

create or replace function tenant_config.setting_versions_prevent_tampering()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.state in ('published', 'abandoned') then
      raise exception 'cannot delete an immutable setting version (% is %)', old.id, old.state
        using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if old.state in ('published', 'abandoned') then
      raise exception 'cannot modify an immutable setting version (% is %)', old.id, old.state
        using errcode = '42501';
    end if;

    if old.state = 'draft' and new.state not in ('draft', 'published', 'abandoned') then
      raise exception 'invalid setting version state transition from % to %', old.state, new.state
        using errcode = '22000';
    end if;
  end if;

  return new;
end;
$$;
alter function tenant_config.setting_versions_prevent_tampering() owner to m1_config_owner;
create trigger setting_versions_tamper_trg
  before update or delete on tenant_config.setting_versions
  for each row execute function tenant_config.setting_versions_prevent_tampering();
create or replace function tenant_config.setting_values_prevent_tampering()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_version_state text;
begin
  select state into v_version_state
  from tenant_config.setting_versions
  where id = coalesce(new.setting_version_id, old.setting_version_id);

  if v_version_state != 'draft' then
    raise exception 'cannot insert, update, or delete setting values for a non-draft version (current state: %)', v_version_state
      using errcode = '42501';
  end if;

  return coalesce(new, old);
end;
$$;
alter function tenant_config.setting_values_prevent_tampering() owner to m1_config_owner;
create trigger setting_values_tamper_trg
  before insert or update or delete on tenant_config.setting_values
  for each row execute function tenant_config.setting_values_prevent_tampering();
-- 6. Seed Permissions
insert into iam.permissions (key, domain, description, risk_level, assignable_to_tenant_roles)
values
  ('settings.read', 'config', 'Read tenant settings and effective configuration', 'low', true),
  ('settings.manage', 'config', 'Draft, edit, and publish tenant configuration versions', 'critical', true)
on conflict (key) do nothing;
-- Grant permissions to Owner role across existing tenants
insert into iam.role_permissions (tenant_id, role_id, permission_key, created_by)
select r.tenant_id, r.id, p.key, r.created_by
from iam.roles r
cross join (
  values ('settings.read'), ('settings.manage')
) as p(key)
where r.is_owner_role = true and r.state = 'active'
on conflict (tenant_id, role_id, permission_key) do nothing;
-- 7. Seed Initial Setting Definitions
insert into tenant_config.setting_definitions (
  key, domain, description, data_type, allowed_scopes,
  default_boolean, default_integer, default_numeric, default_text, default_enum,
  enum_values, numeric_min, numeric_max, is_sensitive
) values
  ('purchase.approval_threshold', 'purchasing', 'Threshold above which quick purchase requires approval', 'numeric', array['tenant','project'], null, null, 250.000000, null, null, null, 0.000000, 1000000.000000, false),
  ('purchase.mode', 'purchasing', 'Procurement and purchasing workflow mode', 'enum', array['tenant'], null, null, null, null, 'quick', array['quick','requisition','rfq'], null, null, false),
  ('client.finances.visibility', 'client_portal', 'Client statement financial disclosure detail level', 'enum', array['tenant','project'], null, null, null, null, 'summary', array['hidden','summary','itemized'], null, null, false),
  ('accounting.default_currency', 'finance', 'Default operating currency for the company', 'enum', array['tenant'], null, null, null, null, 'USD', array['USD','ZAR','ZWG'], null, null, false),
  ('security.mfa_enforced', 'security', 'Enforce mandatory two-factor authentication for company staff', 'boolean', array['tenant'], false, null, null, null, null, null, null, null, true),
  ('tax.registration_number', 'finance', 'National statutory tax or VAT registration identifier', 'text', array['tenant'], null, null, null, 'UNSET', null, null, null, null, true)
on conflict (key) do update set
  description = excluded.description,
  default_numeric = excluded.default_numeric,
  default_enum = excluded.default_enum,
  default_boolean = excluded.default_boolean,
  default_text = excluded.default_text,
  is_sensitive = excluded.is_sensitive;
-- 8. Private RPC Functions

-- 8.1. rpc_private.list_setting_definitions
create or replace function rpc_private.list_setting_definitions(
  p_tenant_id uuid default null
) returns jsonb
language plpgsql security definer stable set search_path=''
as $$
declare
  v_uid uuid;
  v_has_manage boolean := false;
  v_result jsonb;
begin
  v_uid := security.gateway_uid();
  if v_uid is null then
    perform set_config('response.status', '401', true);
    raise exception 'authentication required' using errcode = '42501';
  end if;

  if p_tenant_id is not null then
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
        when sd.is_sensitive and not v_has_manage then '[REDACTED]'
        when sd.data_type = 'boolean' then to_jsonb(sd.default_boolean)
        when sd.data_type = 'integer' then to_jsonb(sd.default_integer)
        when sd.data_type = 'numeric' then to_jsonb(sd.default_numeric)
        when sd.data_type = 'text' then to_jsonb(sd.default_text)
        when sd.data_type = 'enum' then to_jsonb(sd.default_enum)
        when sd.data_type = 'string_array' then to_jsonb(sd.default_string_array)
      end
    ) order by sd.domain, sd.key
  ), '[]'::jsonb)
  into v_result
  from tenant_config.setting_definitions sd
  where sd.state = 'active';

  return v_result;
end;
$$;
alter function rpc_private.list_setting_definitions(uuid) owner to m1_config_owner;
-- 8.2. rpc_private.get_effective_configuration
create or replace function rpc_private.get_effective_configuration(
  p_tenant_id uuid
) returns jsonb
language plpgsql security definer stable set search_path=''
as $$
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
        when sd.is_sensitive and not v_has_manage then '[REDACTED]'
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
$$;
alter function rpc_private.get_effective_configuration(uuid) owner to m1_config_owner;
-- 8.3. rpc_private.create_setting_version_draft
create or replace function rpc_private.create_setting_version_draft(
  p_tenant_id uuid,
  p_reason text,
  p_base_version_id uuid default null
) returns jsonb
language plpgsql security definer volatile set search_path=''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_base_id uuid;
  v_next_version bigint;
  v_draft record;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  if p_tenant_id is null or p_reason is null or char_length(btrim(p_reason)) < 3 then
    raise exception 'tenant_id and valid reason (min 3 chars) are required' using errcode = '22023';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'settings.manage') then
    raise exception 'forbidden: caller lacks settings.manage permission' using errcode = '42501';
  end if;

  -- Synchronize identity
  insert into iam.identity_refs (user_id, email, email_verified_at, identity_state)
  values (v_user.user_id, lower(btrim(v_user.email)), v_user.email_verified_at, 'active')
  on conflict (user_id) do update set
    email = lower(btrim(excluded.email)),
    email_verified_at = excluded.email_verified_at,
    identity_state = 'active',
    last_synced_at = statement_timestamp();

  -- Determine base version
  if p_base_version_id is not null then
    select id into v_base_id from tenant_config.setting_versions
    where id = p_base_version_id and tenant_id = p_tenant_id and state = 'published';
    if v_base_id is null then
      raise exception 'specified base_version_id does not exist or is not published' using errcode = '22023';
    end if;
  else
    select current_version_id into v_base_id from tenant_config.setting_heads
    where tenant_id = p_tenant_id;
  end if;

  -- Determine next version number
  select coalesce(max(version_number), 0) + 1 into v_next_version
  from tenant_config.setting_versions
  where tenant_id = p_tenant_id;

  -- Insert draft version
  insert into tenant_config.setting_versions (
    tenant_id, version_number, state, reason, created_by, base_version_id
  ) values (
    p_tenant_id, v_next_version, 'draft', btrim(p_reason), v_user.user_id, v_base_id
  ) returning * into v_draft;

  -- Clone base values into new draft if base version exists
  if v_base_id is not null then
    insert into tenant_config.setting_values (
      tenant_id, setting_version_id, setting_key,
      value_boolean, value_integer, value_numeric, value_text, value_enum, value_string_array,
      created_by
    )
    select
      p_tenant_id, v_draft.id, sv.setting_key,
      sv.value_boolean, sv.value_integer, sv.value_numeric, sv.value_text, sv.value_enum, sv.value_string_array,
      v_user.user_id
    from tenant_config.setting_values sv
    where sv.setting_version_id = v_base_id and sv.tenant_id = p_tenant_id;
  end if;

  perform set_config('response.status', '201', true);
  return jsonb_build_object(
    'version_id', v_draft.id,
    'version_number', v_draft.version_number,
    'state', v_draft.state,
    'base_version_id', v_draft.base_version_id,
    'reason', v_draft.reason,
    'created_at', v_draft.created_at
  );
end;
$$;
alter function rpc_private.create_setting_version_draft(uuid, text, uuid) owner to m1_config_owner;
-- 8.4. rpc_private.set_setting_value
create or replace function rpc_private.set_setting_value(
  p_tenant_id uuid,
  p_version_id uuid,
  p_setting_key text,
  p_value jsonb
) returns jsonb
language plpgsql security definer volatile set search_path=''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_version record;
  v_def record;
  v_val_bool boolean := null;
  v_val_int bigint := null;
  v_val_num numeric(20,6) := null;
  v_val_text text := null;
  v_val_enum text := null;
  v_val_arr text[] := null;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  if p_tenant_id is null or p_version_id is null or p_setting_key is null then
    raise exception 'tenant_id, version_id and setting_key are required' using errcode = '22023';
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
    raise exception 'cannot edit values: setting version % is % (must be draft)', p_version_id, v_version.state using errcode = '42501';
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
        raise exception 'setting % exceeds maximum length of %', p_setting_key, v_def.text_max_length using errcode = '22023';
      end if;
      if v_def.text_pattern is not null and not (v_val_text ~ v_def.text_pattern) then
        perform set_config('response.status', '400', true);
        raise exception 'setting % does not match required pattern %', p_setting_key, v_def.text_pattern using errcode = '22023';
      end if;

    when 'enum' then
      if jsonb_typeof(p_value) != 'string' then
        perform set_config('response.status', '400', true);
        raise exception 'setting % requires an enum string, got %', p_setting_key, jsonb_typeof(p_value) using errcode = '22023';
      end if;
      v_val_enum := p_value #>> '{}';
      if v_def.enum_values is not null and not (v_val_enum = any(v_def.enum_values)) then
        perform set_config('response.status', '400', true);
        raise exception 'invalid value for enum setting %: % (allowed: %)', p_setting_key, v_val_enum, array_to_string(v_def.enum_values, ', ') using errcode = '22023';
      end if;

    when 'string_array' then
      if jsonb_typeof(p_value) != 'array' then
        perform set_config('response.status', '400', true);
        raise exception 'setting % requires an array of strings', p_setting_key using errcode = '22023';
      end if;
      select array_agg(x) into v_val_arr from jsonb_array_elements_text(p_value) as t(x);
  end case;

  -- Upsert setting_values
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
    value_string_array = excluded.value_string_array,
    created_by = excluded.created_by,
    created_at = clock_timestamp();

  perform set_config('response.status', '200', true);
  return jsonb_build_object(
    'setting_key', p_setting_key,
    'version_id', p_version_id,
    'status', 'staged'
  );
end;
$$;
alter function rpc_private.set_setting_value(uuid, uuid, text, jsonb) owner to m1_config_owner;
-- 8.5. rpc_private.publish_setting_version
create or replace function rpc_private.publish_setting_version(
  p_tenant_id uuid,
  p_version_id uuid
) returns jsonb
language plpgsql security definer volatile set search_path=''
as $$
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
    raise exception 'version % is not a draft (current state: %)', p_version_id, v_version.state using errcode = '42501';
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
$$;
alter function rpc_private.publish_setting_version(uuid, uuid) owner to m1_config_owner;
-- 8.6. rpc_private.abandon_setting_version
create or replace function rpc_private.abandon_setting_version(
  p_tenant_id uuid,
  p_version_id uuid
) returns jsonb
language plpgsql security definer volatile set search_path=''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_version record;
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

  select * into v_version from tenant_config.setting_versions
  where id = p_version_id and tenant_id = p_tenant_id
  for update;

  if v_version.id is null then
    raise exception 'setting version % not found in this tenant', p_version_id using errcode = '22023';
  end if;

  if v_version.state != 'draft' then
    perform set_config('response.status', '409', true);
    raise exception 'cannot abandon version %: current state is % (must be draft)', p_version_id, v_version.state using errcode = '42501';
  end if;

  update tenant_config.setting_versions
  set state = 'abandoned',
      abandoned_at = clock_timestamp(),
      abandoned_by = v_user.user_id,
      lock_version = lock_version + 1
  where id = p_version_id;

  perform set_config('response.status', '200', true);
  return jsonb_build_object(
    'version_id', p_version_id,
    'state', 'abandoned'
  );
end;
$$;
alter function rpc_private.abandon_setting_version(uuid, uuid) owner to m1_config_owner;
-- 8.7. rpc_private.list_setting_versions
create or replace function rpc_private.list_setting_versions(
  p_tenant_id uuid
) returns jsonb
language plpgsql security definer stable set search_path=''
as $$
declare
  v_uid uuid;
  v_membership_id uuid;
  v_versions jsonb;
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

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', sv.id,
      'version_number', sv.version_number,
      'state', sv.state,
      'reason', sv.reason,
      'content_hash', encode(sv.content_hash, 'hex'),
      'base_version_id', sv.base_version_id,
      'created_at', sv.created_at,
      'published_at', sv.published_at,
      'abandoned_at', sv.abandoned_at,
      'is_current_head', (sh.current_version_id = sv.id)
    ) order by sv.version_number desc
  ), '[]'::jsonb)
  into v_versions
  from tenant_config.setting_versions sv
  left join tenant_config.setting_heads sh
    on sh.tenant_id = sv.tenant_id
  where sv.tenant_id = p_tenant_id;

  return v_versions;
end;
$$;
alter function rpc_private.list_setting_versions(uuid) owner to m1_config_owner;
-- 9. Public RPC Wrappers (SECURITY INVOKER)

create or replace function public.m1_list_setting_definitions(
  p_tenant_id uuid default null
) returns jsonb
language sql security invoker stable set search_path=''
as $$
  select rpc_private.list_setting_definitions(p_tenant_id);
$$;
alter function public.m1_list_setting_definitions(uuid) owner to postgres;
create or replace function public.m1_get_effective_configuration(
  p_tenant_id uuid
) returns jsonb
language sql security invoker stable set search_path=''
as $$
  select rpc_private.get_effective_configuration(p_tenant_id);
$$;
alter function public.m1_get_effective_configuration(uuid) owner to postgres;
create or replace function public.m1_create_setting_version_draft(
  p_tenant_id uuid,
  p_reason text,
  p_base_version_id uuid default null
) returns jsonb
language sql security invoker volatile set search_path=''
as $$
  select rpc_private.create_setting_version_draft(p_tenant_id, p_reason, p_base_version_id);
$$;
alter function public.m1_create_setting_version_draft(uuid, text, uuid) owner to postgres;
create or replace function public.m1_set_setting_value(
  p_tenant_id uuid,
  p_version_id uuid,
  p_setting_key text,
  p_value jsonb
) returns jsonb
language sql security invoker volatile set search_path=''
as $$
  select rpc_private.set_setting_value(p_tenant_id, p_version_id, p_setting_key, p_value);
$$;
alter function public.m1_set_setting_value(uuid, uuid, text, jsonb) owner to postgres;
create or replace function public.m1_publish_setting_version(
  p_tenant_id uuid,
  p_version_id uuid
) returns jsonb
language sql security invoker volatile set search_path=''
as $$
  select rpc_private.publish_setting_version(p_tenant_id, p_version_id);
$$;
alter function public.m1_publish_setting_version(uuid, uuid) owner to postgres;
create or replace function public.m1_abandon_setting_version(
  p_tenant_id uuid,
  p_version_id uuid
) returns jsonb
language sql security invoker volatile set search_path=''
as $$
  select rpc_private.abandon_setting_version(p_tenant_id, p_version_id);
$$;
alter function public.m1_abandon_setting_version(uuid, uuid) owner to postgres;
create or replace function public.m1_list_setting_versions(
  p_tenant_id uuid
) returns jsonb
language sql security invoker stable set search_path=''
as $$
  select rpc_private.list_setting_versions(p_tenant_id);
$$;
alter function public.m1_list_setting_versions(uuid) owner to postgres;
-- Wrapper grants: revoke from anon, grant to authenticated only
revoke all on function public.m1_list_setting_definitions(uuid) from public, anon;
grant execute on function public.m1_list_setting_definitions(uuid) to authenticated;
revoke all on function public.m1_get_effective_configuration(uuid) from public, anon;
grant execute on function public.m1_get_effective_configuration(uuid) to authenticated;
revoke all on function public.m1_create_setting_version_draft(uuid, text, uuid) from public, anon;
grant execute on function public.m1_create_setting_version_draft(uuid, text, uuid) to authenticated;
revoke all on function public.m1_set_setting_value(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.m1_set_setting_value(uuid, uuid, text, jsonb) to authenticated;
revoke all on function public.m1_publish_setting_version(uuid, uuid) from public, anon;
grant execute on function public.m1_publish_setting_version(uuid, uuid) to authenticated;
revoke all on function public.m1_abandon_setting_version(uuid, uuid) from public, anon;
grant execute on function public.m1_abandon_setting_version(uuid, uuid) to authenticated;
revoke all on function public.m1_list_setting_versions(uuid) from public, anon;
grant execute on function public.m1_list_setting_versions(uuid) to authenticated;
revoke m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner, m1_config_owner from postgres;
