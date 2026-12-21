-- Exported unchanged from the live migration history: 202610150014 m1_module_registry.
-- M1-005: Module Registry, Dependencies, and Feature Entitlements
-- Migration 0014: Authorizes tenant_config schema, module catalogue, and entitlement governance

grant m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner to postgres;
-- 1. Create m1_config_owner role if not exists
do $$ begin
  if not exists (select 1 from pg_roles where rolname='m1_config_owner') then
    create role m1_config_owner nologin nobypassrls nocreatedb nocreaterole noinherit;
  end if;
end $$;
grant m1_config_owner to postgres;
-- 2. Create tenant_config schema
create schema if not exists tenant_config authorization m1_config_owner;
revoke all on schema tenant_config from public, anon, authenticated;
grant usage on schema tenant_config to m1_platform_owner, m1_iam_owner, m1_operations_owner, postgres;
-- Allow m1_config_owner execution of gateway proxy functions
grant execute on function security.gateway_uid(), security.gateway_jwt(), security.gateway_verified_identity() to m1_config_owner;
grant execute on function security.active_membership_id(uuid), security.has_permission(uuid, text) to m1_config_owner;
-- Schema usages for m1_config_owner
grant usage, create on schema rpc_private to m1_config_owner;
grant usage on schema iam, operations, platform, extensions to m1_config_owner;
grant select on platform.tenants to m1_config_owner;
grant select, insert, update on iam.identity_refs to m1_config_owner;
grant select on iam.memberships, iam.membership_roles, iam.roles, iam.permissions, iam.role_permissions to m1_config_owner;
grant select, insert on operations.audit_events, operations.outbox_events to m1_config_owner;
grant select, insert, update on operations.idempotency_records to m1_config_owner;
-- Allow m1_platform_owner table access
grant select, insert, update on platform.tenants to m1_platform_owner;
-- 3. Table: platform.module_definitions (Global Catalogue)
create table if not exists platform.module_definitions (
  key text primary key,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 100),
  description text not null check (char_length(btrim(description)) <= 1000),
  classification text not null check (classification in ('infrastructure', 'mandatory', 'optional')),
  maturity text not null check (maturity in ('m1', 'm2', 'm3', 'm4', 'm5', 'later')),
  is_user_visible boolean not null default true,
  state text not null default 'active' check (state in ('active', 'retired')),
  catalogue_version bigint not null default 1 check (catalogue_version > 0),
  created_at timestamptz not null default clock_timestamp(),
  retired_at timestamptz
);
alter table platform.module_definitions owner to m1_platform_owner;
grant select on platform.module_definitions to m1_config_owner, m1_iam_owner, postgres;
alter table platform.module_definitions enable row level security;
alter table platform.module_definitions force row level security;
-- 4. Table: platform.module_dependencies (Global DAG)
create table if not exists platform.module_dependencies (
  module_key text not null references platform.module_definitions(key) on update restrict on delete restrict,
  depends_on_module_key text not null references platform.module_definitions(key) on update restrict on delete restrict,
  dependency_kind text not null check (dependency_kind in ('runtime', 'activation', 'historical_read')),
  created_at timestamptz not null default clock_timestamp(),
  primary key (module_key, depends_on_module_key, dependency_kind),
  check (module_key != depends_on_module_key)
);
alter table platform.module_dependencies owner to m1_platform_owner;
grant select on platform.module_dependencies to m1_config_owner, m1_iam_owner, postgres;
alter table platform.module_dependencies enable row level security;
alter table platform.module_dependencies force row level security;
-- 5. Table: tenant_config.tenant_entitlements (Feature Licenses)
create table if not exists tenant_config.tenant_entitlements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  module_key text not null references platform.module_definitions(key) on update restrict on delete restrict,
  source text not null check (source in ('local_test', 'manual', 'subscription')),
  state text not null check (state in ('active', 'suspended', 'expired', 'revoked')),
  starts_at timestamptz not null default clock_timestamp(),
  ends_at timestamptz,
  seat_limit integer check (seat_limit is null or seat_limit > 0),
  project_limit integer check (project_limit is null or project_limit > 0),
  created_at timestamptz not null default clock_timestamp(),
  unique (tenant_id, id)
);
create unique index if not exists tenant_entitlements_active_uidx
  on tenant_config.tenant_entitlements(tenant_id, module_key)
  where (state = 'active');
alter table tenant_config.tenant_entitlements owner to m1_config_owner;
grant select on tenant_config.tenant_entitlements to m1_iam_owner, postgres;
alter table tenant_config.tenant_entitlements enable row level security;
alter table tenant_config.tenant_entitlements force row level security;
-- 6. Table: tenant_config.tenant_modules (Tenant Module State)
create table if not exists tenant_config.tenant_modules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  module_key text not null references platform.module_definitions(key) on update restrict on delete restrict,
  state text not null check (state in ('inactive', 'activating', 'active', 'deactivating', 'blocked')),
  activated_at timestamptz,
  activated_by uuid references iam.identity_refs(user_id) on update restrict on delete restrict,
  deactivated_at timestamptz,
  deactivated_by uuid references iam.identity_refs(user_id) on update restrict on delete restrict,
  state_reason text,
  entitlement_id uuid,
  read_only_history boolean not null default false,
  version bigint not null default 1,
  unique (tenant_id, module_key),
  unique (tenant_id, id),
  foreign key (tenant_id, entitlement_id) references tenant_config.tenant_entitlements(tenant_id, id) on update restrict on delete restrict
);
alter table tenant_config.tenant_modules owner to m1_config_owner;
grant select on tenant_config.tenant_modules to m1_iam_owner, postgres;
alter table tenant_config.tenant_modules enable row level security;
alter table tenant_config.tenant_modules force row level security;
-- Revoke any accidental table grants from anon, authenticated, public
revoke all on platform.module_definitions, platform.module_dependencies from public, anon, authenticated;
revoke all on tenant_config.tenant_entitlements, tenant_config.tenant_modules from public, anon, authenticated;
-- RLS Policies
create policy module_definitions_read on platform.module_definitions
  for select to authenticated using (state = 'active');
create policy module_dependencies_read on platform.module_dependencies
  for select to authenticated using (true);
create policy tenant_entitlements_select on tenant_config.tenant_entitlements
  for select to authenticated
  using (
    tenant_id in (
      select m.tenant_id from iam.memberships m
      where m.user_id = security.gateway_uid() and m.state = 'active'
    )
  );
create policy tenant_modules_select on tenant_config.tenant_modules
  for select to authenticated
  using (
    tenant_id in (
      select m.tenant_id from iam.memberships m
      where m.user_id = security.gateway_uid() and m.state = 'active'
    )
  );
-- 7. Seed Permissions
insert into iam.permissions (key, domain, description, risk_level, assignable_to_tenant_roles)
values
  ('modules.read', 'modules', 'Read tenant module catalog, active states, and entitlements', 'low', true),
  ('modules.manage', 'modules', 'Activate and deactivate tenant modules', 'critical', true)
on conflict (key) do nothing;
-- Grant permissions to Owner role across existing tenants
insert into iam.role_permissions (tenant_id, role_id, permission_key, created_by)
select r.tenant_id, r.id, p.key, r.created_by
from iam.roles r
cross join (
  values ('modules.read'), ('modules.manage')
) as p(key)
where r.is_owner_role = true and r.state = 'active'
on conflict (tenant_id, role_id, permission_key) do nothing;
-- 8. Seed Core Module Definitions
insert into platform.module_definitions (key, display_name, description, classification, maturity, is_user_visible)
values
  ('tenancy', 'Tenancy & Platform', 'Core company onboarding, tenant lifecycle and branding', 'infrastructure', 'm1', true),
  ('iam', 'Identity & Access', 'Memberships, roles, permissions and authentication', 'infrastructure', 'm1', true),
  ('module_registry', 'Module Registry', 'Module catalogue, entitlements and dependency governance', 'infrastructure', 'm1', true),
  ('configuration', 'Configuration Engine', 'Typed settings registry, versioning and inheritance', 'infrastructure', 'm1', true),
  ('operations', 'Operations & Audit', 'Audit trail, outbox events and idempotency records', 'infrastructure', 'm1', true),
  ('crm', 'Clients & Contacts', 'Clients, contacts, enquiries and communication records', 'mandatory', 'm2', true),
  ('projects', 'Projects & Sites', 'Projects, sites, cost codes, phases and milestones', 'mandatory', 'm2', true),
  ('documents', 'Evidence & Documents', 'Private file storage, upload intents and metadata', 'mandatory', 'm2', true),
  ('progress', 'Field Progress', 'Site diary, milestone reports and photo review', 'mandatory', 'm2', true),
  ('ledger', 'Core Subledger & Funding', 'Balanced journals, manual deposits and allocations', 'mandatory', 'm3', true),
  ('purchasing', 'Hardware Purchasing', 'Quick hardware purchases, receipts and direct delivery', 'optional', 'm4', true),
  ('approvals', 'Approval Engine', 'Configurable approval policies, thresholds and decisions', 'optional', 'm4', true),
  ('budget', 'Budget & Cost Control', 'Budget baselines, commitments and cost variance', 'optional', 'm4', true),
  ('client_portal', 'Client Portal', 'Client-facing project disclosures, progress and statements', 'optional', 'm5', true),
  ('procurement', 'Commercial Procurement', 'Requisitions, RFQs, POs and supplier invoices', 'optional', 'later', true)
on conflict (key) do update set
  display_name = excluded.display_name,
  description = excluded.description,
  classification = excluded.classification,
  maturity = excluded.maturity;
-- Seed Module Dependencies
insert into platform.module_dependencies (module_key, depends_on_module_key, dependency_kind)
values
  ('projects', 'crm', 'runtime'),
  ('progress', 'projects', 'runtime'),
  ('documents', 'projects', 'runtime'),
  ('ledger', 'projects', 'runtime'),
  ('purchasing', 'ledger', 'runtime'),
  ('purchasing', 'projects', 'runtime'),
  ('approvals', 'configuration', 'runtime'),
  ('budget', 'projects', 'runtime'),
  ('client_portal', 'projects', 'runtime'),
  ('procurement', 'purchasing', 'runtime')
on conflict (module_key, depends_on_module_key, dependency_kind) do nothing;
-- 9. Private RPC Functions

-- 9.1. rpc_private.list_modules
create or replace function rpc_private.list_modules(
  p_tenant_id uuid
) returns jsonb
language plpgsql security definer stable set search_path=''
as $$
declare
  v_uid uuid;
  v_membership_id uuid;
  v_modules jsonb;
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

  if not security.has_permission(p_tenant_id, 'modules.read') then
    raise exception 'forbidden: caller lacks modules.read permission' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'key', md.key,
      'display_name', md.display_name,
      'description', md.description,
      'classification', md.classification,
      'maturity', md.maturity,
      'is_user_visible', md.is_user_visible,
      'state', case
        when md.classification = 'infrastructure' then 'active'
        else coalesce(tm.state, 'inactive')
      end,
      'is_active', case
        when md.classification = 'infrastructure' then true
        when tm.state = 'active' then true
        else false
      end,
      'read_only_history', coalesce(tm.read_only_history, false),
      'activated_at', tm.activated_at,
      'deactivated_at', tm.deactivated_at,
      'entitlement', case
        when te.id is not null then jsonb_build_object(
          'id', te.id,
          'state', te.state,
          'source', te.source,
          'is_valid', (te.state = 'active' and (te.ends_at is null or te.ends_at > clock_timestamp())),
          'ends_at', te.ends_at
        )
        else null
      end,
      'dependencies', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'depends_on', dep.depends_on_module_key,
          'kind', dep.dependency_kind
        )), '[]'::jsonb)
        from platform.module_dependencies dep
        where dep.module_key = md.key
      )
    ) order by
      case md.classification
        when 'infrastructure' then 1
        when 'mandatory' then 2
        when 'optional' then 3
      end,
      md.key
  ), '[]'::jsonb)
  into v_modules
  from platform.module_definitions md
  left join tenant_config.tenant_modules tm
    on tm.module_key = md.key and tm.tenant_id = p_tenant_id
  left join tenant_config.tenant_entitlements te
    on te.module_key = md.key and te.tenant_id = p_tenant_id and te.state = 'active'
  where md.state = 'active';

  return v_modules;
end;
$$;
alter function rpc_private.list_modules(uuid) owner to m1_config_owner;
-- 9.2. rpc_private.activate_module
create or replace function rpc_private.activate_module(
  p_tenant_id uuid,
  p_module_key text,
  p_idempotency_key text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer volatile set search_path=''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_mod record;
  v_ent record;
  v_dep record;
  v_missing_dep text;
  v_tm record;
  v_result jsonb;
  v_audit_id uuid;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  if p_tenant_id is null or p_module_key is null then
    raise exception 'tenant_id and module_key are required' using errcode = '22023';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'modules.manage') then
    raise exception 'forbidden: caller lacks modules.manage permission' using errcode = '42501';
  end if;

  -- Verify module definition exists and is active
  select * into v_mod from platform.module_definitions
  where key = p_module_key and state = 'active';

  if v_mod.key is null then
    raise exception 'module % not found or not active in catalogue', p_module_key using errcode = '22023';
  end if;

  if v_mod.classification = 'infrastructure' then
    -- Infrastructure modules are always active
    return jsonb_build_object(
      'module_key', p_module_key,
      'state', 'active',
      'classification', 'infrastructure',
      'message', 'infrastructure module is always active'
    );
  end if;

  -- For optional modules, verify active unexpired entitlement
  if v_mod.classification = 'optional' then
    select * into v_ent from tenant_config.tenant_entitlements
    where tenant_id = p_tenant_id
      and module_key = p_module_key
      and state = 'active'
      and (ends_at is null or ends_at > clock_timestamp())
    order by starts_at desc
    limit 1;

    if v_ent.id is null then
      perform set_config('response.status', '403', true);
      raise exception 'forbidden: tenant lacks an active entitlement for optional module %', p_module_key using errcode = '42501';
    end if;
  end if;

  -- Verify dependencies
  for v_dep in
    select depends_on_module_key from platform.module_dependencies
    where module_key = p_module_key and dependency_kind in ('runtime', 'activation')
  loop
    -- Check if dependent module is active
    if not exists (
      select 1 from platform.module_definitions md
      left join tenant_config.tenant_modules tm
        on tm.module_key = md.key and tm.tenant_id = p_tenant_id
      where md.key = v_dep.depends_on_module_key
        and (md.classification = 'infrastructure' or tm.state = 'active')
    ) then
      perform set_config('response.status', '409', true);
      raise exception 'cannot activate module %: required prerequisite module % is not active', p_module_key, v_dep.depends_on_module_key using errcode = '23503';
    end if;
  end loop;

  -- Synchronize identity
  insert into iam.identity_refs (user_id, email, email_verified_at, identity_state)
  values (v_user.user_id, lower(btrim(v_user.email)), v_user.email_verified_at, 'active')
  on conflict (user_id) do update set
    email = lower(btrim(excluded.email)),
    email_verified_at = excluded.email_verified_at,
    identity_state = 'active',
    last_synced_at = statement_timestamp();

  -- Upsert tenant_modules with row lock
  insert into tenant_config.tenant_modules (
    tenant_id, module_key, state, activated_at, activated_by,
    entitlement_id, read_only_history, version
  ) values (
    p_tenant_id, p_module_key, 'active', clock_timestamp(), v_user.user_id,
    v_ent.id, false, 1
  )
  on conflict (tenant_id, module_key) do update set
    state = 'active',
    activated_at = clock_timestamp(),
    activated_by = v_user.user_id,
    deactivated_at = null,
    deactivated_by = null,
    state_reason = null,
    entitlement_id = coalesce(excluded.entitlement_id, tenant_config.tenant_modules.entitlement_id),
    read_only_history = false,
    version = tenant_config.tenant_modules.version + 1
  returning * into v_tm;

  -- Record audit event
  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'module.activated', 'module', p_module_key, 'succeeded',
    jsonb_build_object('module_key', p_module_key, 'entitlement_id', v_ent.id)
  );

  -- Record outbox event
  insert into operations.outbox_events (
    tenant_id, aggregate_type, aggregate_id, event_type, event_version, payload, request_id
  ) values (
    p_tenant_id, 'module', p_module_key, 'module.state_changed', 1,
    jsonb_build_object(
      'tenant_id', p_tenant_id,
      'module_key', p_module_key,
      'previous_state', 'inactive',
      'new_state', 'active',
      'actor_user_id', v_user.user_id
    ),
    coalesce(p_request_id, gen_random_uuid())
  );

  v_result := jsonb_build_object(
    'module_key', v_tm.module_key,
    'state', v_tm.state,
    'activated_at', v_tm.activated_at,
    'version', v_tm.version
  );

  perform set_config('response.status', '200', true);
  return v_result;
end;
$$;
alter function rpc_private.activate_module(uuid, text, text, uuid, uuid) owner to m1_config_owner;
-- 9.3. rpc_private.deactivate_module
create or replace function rpc_private.deactivate_module(
  p_tenant_id uuid,
  p_module_key text,
  p_reason text default null,
  p_idempotency_key text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer volatile set search_path=''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_mod record;
  v_active_dep record;
  v_tm record;
  v_result jsonb;
  v_audit_id uuid;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  if p_tenant_id is null or p_module_key is null then
    raise exception 'tenant_id and module_key are required' using errcode = '22023';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'modules.manage') then
    raise exception 'forbidden: caller lacks modules.manage permission' using errcode = '42501';
  end if;

  -- Verify module definition
  select * into v_mod from platform.module_definitions where key = p_module_key;
  if v_mod.key is null then
    raise exception 'module % not found', p_module_key using errcode = '22023';
  end if;

  if v_mod.classification = 'infrastructure' then
    perform set_config('response.status', '403', true);
    raise exception 'forbidden: mandatory infrastructure module % cannot be deactivated', p_module_key using errcode = '42501';
  end if;

  -- Check if other active tenant modules depend on this module
  for v_active_dep in
    select md.module_key from platform.module_dependencies md
    join tenant_config.tenant_modules tm
      on tm.module_key = md.module_key and tm.tenant_id = p_tenant_id
    where md.depends_on_module_key = p_module_key
      and md.dependency_kind in ('runtime', 'activation')
      and tm.state = 'active'
  loop
    perform set_config('response.status', '409', true);
    raise exception 'cannot deactivate module %: active dependent module % requires it', p_module_key, v_active_dep.module_key using errcode = '23503';
  end loop;

  -- Synchronize identity
  insert into iam.identity_refs (user_id, email, email_verified_at, identity_state)
  values (v_user.user_id, lower(btrim(v_user.email)), v_user.email_verified_at, 'active')
  on conflict (user_id) do update set
    email = lower(btrim(excluded.email)),
    email_verified_at = excluded.email_verified_at,
    identity_state = 'active',
    last_synced_at = statement_timestamp();

  -- Update tenant_modules to inactive, preserving history
  update tenant_config.tenant_modules
  set state = 'inactive',
      deactivated_at = clock_timestamp(),
      deactivated_by = v_user.user_id,
      state_reason = p_reason,
      read_only_history = true,
      version = version + 1
  where tenant_id = p_tenant_id and module_key = p_module_key
  returning * into v_tm;

  if v_tm.id is null then
    -- Module was never activated, insert as inactive
    insert into tenant_config.tenant_modules (
      tenant_id, module_key, state, deactivated_at, deactivated_by,
      state_reason, read_only_history, version
    ) values (
      p_tenant_id, p_module_key, 'inactive', clock_timestamp(), v_user.user_id,
      p_reason, true, 1
    ) returning * into v_tm;
  end if;

  -- Record audit event
  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'module.deactivated', 'module', p_module_key, 'succeeded',
    jsonb_build_object('module_key', p_module_key, 'reason', p_reason, 'read_only_history', true)
  );

  -- Record outbox event
  insert into operations.outbox_events (
    tenant_id, aggregate_type, aggregate_id, event_type, event_version, payload, request_id
  ) values (
    p_tenant_id, 'module', p_module_key, 'module.state_changed', 1,
    jsonb_build_object(
      'tenant_id', p_tenant_id,
      'module_key', p_module_key,
      'previous_state', 'active',
      'new_state', 'inactive',
      'read_only_history', true,
      'actor_user_id', v_user.user_id
    ),
    coalesce(p_request_id, gen_random_uuid())
  );

  v_result := jsonb_build_object(
    'module_key', v_tm.module_key,
    'state', v_tm.state,
    'read_only_history', v_tm.read_only_history,
    'deactivated_at', v_tm.deactivated_at,
    'version', v_tm.version
  );

  perform set_config('response.status', '200', true);
  return v_result;
end;
$$;
alter function rpc_private.deactivate_module(uuid, text, text, text, uuid, uuid) owner to m1_config_owner;
-- 9.4. rpc_private.grant_tenant_entitlement (Test / Provisioning Helper)
create or replace function rpc_private.grant_tenant_entitlement(
  p_tenant_id uuid,
  p_module_key text,
  p_source text default 'local_test',
  p_ends_at timestamptz default null,
  p_seat_limit integer default null,
  p_project_limit integer default null
) returns jsonb
language plpgsql security definer volatile set search_path=''
as $$
declare
  v_ent record;
begin
  if p_tenant_id is null or p_module_key is null then
    raise exception 'tenant_id and module_key are required' using errcode = '22023';
  end if;

  if p_source != 'local_test' then
    perform set_config('response.status', '403', true);
    raise exception 'unauthorized: grant_tenant_entitlement only permits local_test source in dev environment' using errcode = '42501';
  end if;

  insert into tenant_config.tenant_entitlements (
    tenant_id, module_key, source, state, starts_at, ends_at, seat_limit, project_limit
  ) values (
    p_tenant_id, p_module_key, p_source, 'active', clock_timestamp(), p_ends_at, p_seat_limit, p_project_limit
  )
  on conflict (tenant_id, module_key) where (state = 'active')
  do update set
    ends_at = excluded.ends_at,
    seat_limit = excluded.seat_limit,
    project_limit = excluded.project_limit,
    starts_at = clock_timestamp()
  returning * into v_ent;

  perform set_config('response.status', '201', true);
  return jsonb_build_object(
    'entitlement_id', v_ent.id,
    'tenant_id', v_ent.tenant_id,
    'module_key', v_ent.module_key,
    'state', v_ent.state,
    'source', v_ent.source,
    'ends_at', v_ent.ends_at
  );
end;
$$;
alter function rpc_private.grant_tenant_entitlement(uuid, text, text, timestamptz, integer, integer) owner to m1_config_owner;
-- 10. Public RPC Wrappers (SECURITY INVOKER)

create or replace function public.m1_list_modules(
  p_tenant_id uuid
) returns jsonb
language sql security invoker stable set search_path=''
as $$
  select rpc_private.list_modules(p_tenant_id);
$$;
alter function public.m1_list_modules(uuid) owner to postgres;
create or replace function public.m1_activate_module(
  p_tenant_id uuid,
  p_module_key text,
  p_idempotency_key text default null
) returns jsonb
language sql security invoker volatile set search_path=''
as $$
  select rpc_private.activate_module(p_tenant_id, p_module_key, p_idempotency_key);
$$;
alter function public.m1_activate_module(uuid, text, text) owner to postgres;
create or replace function public.m1_deactivate_module(
  p_tenant_id uuid,
  p_module_key text,
  p_reason text default null,
  p_idempotency_key text default null
) returns jsonb
language sql security invoker volatile set search_path=''
as $$
  select rpc_private.deactivate_module(p_tenant_id, p_module_key, p_reason, p_idempotency_key);
$$;
alter function public.m1_deactivate_module(uuid, text, text, text) owner to postgres;
-- Wrapper grants: revoke from anon, grant to authenticated only
revoke all on function public.m1_list_modules(uuid) from public, anon;
grant execute on function public.m1_list_modules(uuid) to authenticated;
revoke all on function public.m1_activate_module(uuid, text, text) from public, anon;
grant execute on function public.m1_activate_module(uuid, text, text) to authenticated;
revoke all on function public.m1_deactivate_module(uuid, text, text, text) from public, anon;
grant execute on function public.m1_deactivate_module(uuid, text, text, text) to authenticated;
revoke m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner, m1_config_owner from postgres;
