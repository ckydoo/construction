-- Exported unchanged from the live migration history: 202610150017 m2_projects_foundation.
-- M2 Project Management Foundation: Projects, Sites, Team Assignments, Tasks, and Daily Progress
-- Migration 0017: Schema, Tables, IAM Permissions, RLS Policies, and Private/Public RPCs

-- 1. Create Projects Owner Role
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'm2_projects_owner') then
    create role m2_projects_owner nologin nobypassrls nocreatedb nocreaterole noinherit;
  end if;
end $$;
grant m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner, m1_config_owner, m2_projects_owner to postgres;
-- 2. Create Schema
create schema if not exists projects authorization m2_projects_owner;
revoke all on schema projects from public, anon, authenticated;
grant usage on schema projects to postgres, m2_projects_owner;
grant usage, create on schema rpc_private to m2_projects_owner;
grant usage on schema security, platform, iam, operations, extensions to m2_projects_owner;
grant execute on function security.current_user_id() to m2_projects_owner;
grant execute on function security.active_membership_id(uuid) to m2_projects_owner;
grant execute on function security.has_permission(uuid, text) to m2_projects_owner;
grant execute on function security.gateway_uid() to m2_projects_owner;
grant execute on function security.gateway_jwt() to m2_projects_owner;
grant execute on function security.gateway_verified_identity() to m2_projects_owner;
grant select on platform.tenants to m2_projects_owner;
grant select, insert, update on iam.identity_refs to m2_projects_owner;
grant select on iam.memberships, iam.membership_roles, iam.roles, iam.permissions, iam.role_permissions to m2_projects_owner;
grant select, insert on operations.audit_events, operations.outbox_events to m2_projects_owner;
-- 3. Register IAM Permissions for Project Management
insert into iam.permissions (key, domain, description, risk_level, assignable_to_tenant_roles)
values
  ('projects.read', 'projects', 'Read projects, sites, tasks and daily progress', 'low', true),
  ('projects.manage', 'projects', 'Create, update and archive projects', 'high', true),
  ('sites.manage', 'projects', 'Create and update project sites', 'medium', true),
  ('team.manage', 'projects', 'Assign and release project team members', 'medium', true),
  ('tasks.manage', 'projects', 'Create and manage project tasks', 'medium', true),
  ('progress.create', 'projects', 'Submit daily site progress reports', 'medium', true),
  ('progress.review', 'projects', 'Review and approve daily site progress reports', 'high', true)
on conflict (key) do update set
  domain = excluded.domain,
  description = excluded.description,
  risk_level = excluded.risk_level,
  assignable_to_tenant_roles = excluded.assignable_to_tenant_roles;
-- Grant to all active Owner roles
insert into iam.role_permissions (tenant_id, role_id, permission_key, created_by)
select r.tenant_id, r.id, p.key, r.created_by
from iam.roles r
cross join iam.permissions p
where r.is_owner_role = true and r.state = 'active'
  and p.key in ('projects.read', 'projects.manage', 'sites.manage', 'team.manage', 'tasks.manage', 'progress.create', 'progress.review')
on conflict (tenant_id, role_id, permission_key) do nothing;
-- 4. Tables

-- 4.1 projects.projects
create table if not exists projects.projects (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  project_code text not null check (project_code ~ '^[A-Z0-9_-]{2,30}$'),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  description text check (description is null or char_length(description) <= 2000),
  client_name text check (client_name is null or char_length(btrim(client_name)) between 1 and 120),
  status text not null default 'active' check (status in ('draft', 'active', 'on_hold', 'completed', 'archived')),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  budget numeric(20,4) not null default 0 check (budget >= 0),
  funding_model text not null default 'client_funded' check (funding_model in ('client_funded', 'contractor_funded', 'milestone_disbursed', 'internal')),
  start_date date,
  end_date date,
  created_at timestamptz not null default statement_timestamp(),
  created_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  updated_at timestamptz not null default statement_timestamp(),
  updated_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  version bigint not null default 1 check (version > 0),
  unique (tenant_id, id),
  unique (tenant_id, project_code),
  constraint project_dates_valid check (end_date is null or start_date is null or end_date >= start_date)
);
alter table projects.projects owner to m2_projects_owner;
grant select on projects.projects to postgres, m1_iam_owner;
alter table projects.projects enable row level security;
alter table projects.projects force row level security;
create policy projects_owner_projects on projects.projects to m2_projects_owner using (true) with check (true);
-- 4.2 projects.sites
create table if not exists projects.sites (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  project_id uuid not null,
  site_code text not null check (site_code ~ '^[A-Z0-9_-]{2,30}$'),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  address text check (address is null or char_length(btrim(address)) between 1 and 500),
  status text not null default 'active' check (status in ('active', 'inactive', 'handover', 'closed')),
  created_at timestamptz not null default statement_timestamp(),
  created_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  updated_at timestamptz not null default statement_timestamp(),
  updated_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  version bigint not null default 1 check (version > 0),
  unique (tenant_id, id),
  unique (tenant_id, project_id, site_code),
  foreign key (tenant_id, project_id) references projects.projects(tenant_id, id) on update restrict on delete restrict
);
alter table projects.sites owner to m2_projects_owner;
grant select on projects.sites to postgres, m1_iam_owner;
alter table projects.sites enable row level security;
alter table projects.sites force row level security;
create policy projects_owner_sites on projects.sites to m2_projects_owner using (true) with check (true);
-- 4.3 projects.project_members
create table if not exists projects.project_members (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  project_id uuid not null,
  membership_id uuid not null,
  project_role text not null check (project_role in ('project_manager', 'site_supervisor', 'foreman', 'engineer', 'safety_officer', 'quantity_surveyor', 'worker', 'subcontractor_rep', 'client_rep')),
  assigned_at timestamptz not null default statement_timestamp(),
  assigned_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  status text not null default 'active' check (status in ('active', 'released')),
  unique (tenant_id, project_id, membership_id),
  foreign key (tenant_id, project_id) references projects.projects(tenant_id, id) on update restrict on delete restrict,
  foreign key (tenant_id, membership_id) references iam.memberships(tenant_id, id) on update restrict on delete restrict
);
alter table projects.project_members owner to m2_projects_owner;
grant select on projects.project_members to postgres, m1_iam_owner;
alter table projects.project_members enable row level security;
alter table projects.project_members force row level security;
create policy projects_owner_project_members on projects.project_members to m2_projects_owner using (true) with check (true);
-- 4.4 projects.tasks
create table if not exists projects.tasks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  project_id uuid not null,
  site_id uuid,
  task_code text not null check (task_code ~ '^[A-Z0-9_-]{2,30}$'),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  description text check (description is null or char_length(description) <= 2000),
  status text not null default 'todo' check (status in ('todo', 'in_progress', 'review', 'done', 'blocked', 'cancelled')),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'critical')),
  progress_percent integer not null default 0 check (progress_percent between 0 and 100),
  due_date date,
  assigned_to uuid,
  created_at timestamptz not null default statement_timestamp(),
  created_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  updated_at timestamptz not null default statement_timestamp(),
  updated_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  version bigint not null default 1 check (version > 0),
  unique (tenant_id, id),
  unique (tenant_id, project_id, task_code),
  foreign key (tenant_id, project_id) references projects.projects(tenant_id, id) on update restrict on delete restrict,
  foreign key (tenant_id, site_id) references projects.sites(tenant_id, id) on update restrict on delete set null,
  foreign key (tenant_id, assigned_to) references iam.memberships(tenant_id, id) on update restrict on delete set null
);
alter table projects.tasks owner to m2_projects_owner;
grant select on projects.tasks to postgres, m1_iam_owner;
alter table projects.tasks enable row level security;
alter table projects.tasks force row level security;
create policy projects_owner_tasks on projects.tasks to m2_projects_owner using (true) with check (true);
-- 4.5 projects.daily_progress
create table if not exists projects.daily_progress (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  project_id uuid not null,
  site_id uuid,
  report_date date not null default current_date,
  summary text not null check (char_length(btrim(summary)) between 1 and 2000),
  work_performed text check (work_performed is null or char_length(work_performed) <= 4000),
  weather_condition text check (weather_condition is null or weather_condition in ('sunny', 'cloudy', 'rainy', 'windy', 'extreme_heat', 'storm')),
  workers_count integer not null default 0 check (workers_count >= 0),
  blockers text check (blockers is null or char_length(blockers) <= 2000),
  status text not null default 'submitted' check (status in ('draft', 'submitted', 'reviewed', 'approved')),
  created_at timestamptz not null default statement_timestamp(),
  submitted_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  reviewed_by uuid references iam.identity_refs(user_id) on update restrict on delete set null,
  reviewed_at timestamptz,
  updated_at timestamptz not null default statement_timestamp(),
  updated_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  unique (tenant_id, id),
  foreign key (tenant_id, project_id) references projects.projects(tenant_id, id) on update restrict on delete restrict,
  foreign key (tenant_id, site_id) references projects.sites(tenant_id, id) on update restrict on delete set null
);
alter table projects.daily_progress owner to m2_projects_owner;
grant select on projects.daily_progress to postgres, m1_iam_owner;
alter table projects.daily_progress enable row level security;
alter table projects.daily_progress force row level security;
create policy projects_owner_daily_progress on projects.daily_progress to m2_projects_owner using (true) with check (true);
-- 5. RPC Functions (rpc_private & public wrappers)

--------------------------------------------------------------------------------
-- 5.1 list_projects
--------------------------------------------------------------------------------
create or replace function rpc_private.list_projects(
  p_tenant_id uuid,
  p_status text default null
) returns jsonb
language plpgsql security definer stable set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_projects jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'projects.read') then
    raise exception 'forbidden: caller lacks projects.read permission' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.id,
      'tenant_id', p.tenant_id,
      'project_code', p.project_code,
      'name', p.name,
      'description', p.description,
      'client_name', p.client_name,
      'status', p.status,
      'currency', p.currency,
      'budget', p.budget,
      'funding_model', p.funding_model,
      'start_date', p.start_date,
      'end_date', p.end_date,
      'created_at', p.created_at,
      'version', p.version,
      'sites_count', (select count(*) from projects.sites s where s.tenant_id = p.tenant_id and s.project_id = p.id),
      'tasks_count', (select count(*) from projects.tasks t where t.tenant_id = p.tenant_id and t.project_id = p.id),
      'open_tasks_count', (select count(*) from projects.tasks t where t.tenant_id = p.tenant_id and t.project_id = p.id and t.status in ('todo', 'in_progress', 'review')),
      'team_count', (select count(*) from projects.project_members m where m.tenant_id = p.tenant_id and m.project_id = p.id and m.status = 'active'),
      'daily_reports_count', (select count(*) from projects.daily_progress d where d.tenant_id = p.tenant_id and d.project_id = p.id)
    ) order by p.created_at desc
  ), '[]'::jsonb)
  into v_projects
  from projects.projects p
  where p.tenant_id = p_tenant_id
    and (p_status is null or p.status = p_status);

  return v_projects;
end;
$$;
alter function rpc_private.list_projects(uuid, text) owner to m2_projects_owner;
create or replace function public.list_projects(
  p_tenant_id uuid,
  p_status text default null
) returns jsonb
language plpgsql security invoker stable set search_path = ''
as $$
begin
  return rpc_private.list_projects(p_tenant_id, p_status);
end;
$$;
--------------------------------------------------------------------------------
-- 5.2 get_project
--------------------------------------------------------------------------------
create or replace function rpc_private.get_project(
  p_tenant_id uuid,
  p_project_id uuid
) returns jsonb
language plpgsql security definer stable set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_p record;
  v_result jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'projects.read') then
    raise exception 'forbidden: caller lacks projects.read permission' using errcode = '42501';
  end if;

  select * into v_p from projects.projects
  where tenant_id = p_tenant_id and id = p_project_id;

  if v_p.id is null then
    perform set_config('response.status', '404', true);
    raise exception 'project not found' using errcode = 'P0002';
  end if;

  select jsonb_build_object(
    'id', v_p.id,
    'tenant_id', v_p.tenant_id,
    'project_code', v_p.project_code,
    'name', v_p.name,
    'description', v_p.description,
    'client_name', v_p.client_name,
    'status', v_p.status,
    'currency', v_p.currency,
    'budget', v_p.budget,
    'funding_model', v_p.funding_model,
    'start_date', v_p.start_date,
    'end_date', v_p.end_date,
    'created_at', v_p.created_at,
    'version', v_p.version,
    'sites_count', (select count(*) from projects.sites s where s.tenant_id = v_p.tenant_id and s.project_id = v_p.id),
    'tasks_count', (select count(*) from projects.tasks t where t.tenant_id = v_p.tenant_id and t.project_id = v_p.id),
    'open_tasks_count', (select count(*) from projects.tasks t where t.tenant_id = v_p.tenant_id and t.project_id = v_p.id and t.status in ('todo', 'in_progress', 'review')),
    'completed_tasks_count', (select count(*) from projects.tasks t where t.tenant_id = v_p.tenant_id and t.project_id = v_p.id and t.status = 'done'),
    'team_count', (select count(*) from projects.project_members m where m.tenant_id = v_p.tenant_id and m.project_id = v_p.id and m.status = 'active'),
    'daily_reports_count', (select count(*) from projects.daily_progress d where d.tenant_id = v_p.tenant_id and d.project_id = v_p.id)
  ) into v_result;

  return v_result;
end;
$$;
alter function rpc_private.get_project(uuid, uuid) owner to m2_projects_owner;
create or replace function public.get_project(
  p_tenant_id uuid,
  p_project_id uuid
) returns jsonb
language plpgsql security invoker stable set search_path = ''
as $$
begin
  return rpc_private.get_project(p_tenant_id, p_project_id);
end;
$$;
--------------------------------------------------------------------------------
-- 5.3 create_project
--------------------------------------------------------------------------------
create or replace function rpc_private.create_project(
  p_tenant_id uuid,
  p_project_code text,
  p_name text,
  p_description text default null,
  p_client_name text default null,
  p_budget numeric default 0,
  p_currency text default 'USD',
  p_funding_model text default 'client_funded',
  p_start_date date default null,
  p_end_date date default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_project record;
  v_audit_id uuid;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'projects.manage') then
    raise exception 'forbidden: caller lacks projects.manage permission' using errcode = '42501';
  end if;

  -- Ensure identity_ref exists
  insert into iam.identity_refs (user_id, identity_state, primary_email, email_verified_at, created_at, updated_at)
  values (v_user.user_id, 'active', v_user.email, coalesce(v_user.email_verified_at, clock_timestamp()), clock_timestamp(), clock_timestamp())
  on conflict (user_id) do update set
    updated_at = clock_timestamp(),
    email_verified_at = coalesce(iam.identity_refs.email_verified_at, excluded.email_verified_at);

  -- Duplicate project_code check
  if exists (select 1 from projects.projects where tenant_id = p_tenant_id and project_code = p_project_code) then
    perform set_config('response.status', '409', true);
    raise exception 'a project with code % already exists in this tenant', p_project_code using errcode = '23505';
  end if;

  insert into projects.projects (
    tenant_id, project_code, name, description, client_name,
    budget, currency, funding_model, start_date, end_date,
    created_by, updated_by
  ) values (
    p_tenant_id, upper(btrim(p_project_code)), btrim(p_name), p_description, btrim(p_client_name),
    coalesce(p_budget, 0), coalesce(upper(btrim(p_currency)), 'USD'), coalesce(p_funding_model, 'client_funded'),
    p_start_date, p_end_date, v_user.user_id, v_user.user_id
  )
  returning * into v_project;

  -- Audit log
  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'project.created', 'project', v_project.id::text, 'succeeded',
    jsonb_build_object('project_code', v_project.project_code, 'name', v_project.name, 'budget', v_project.budget)
  );

  -- Outbox event
  insert into operations.outbox_events (
    tenant_id, aggregate_type, aggregate_id, event_type, event_version, payload, request_id
  ) values (
    p_tenant_id, 'project', v_project.id::text, 'project.created', 1,
    jsonb_build_object('project_id', v_project.id, 'project_code', v_project.project_code, 'name', v_project.name),
    coalesce(p_request_id, gen_random_uuid())
  );

  perform set_config('response.status', '201', true);
  return jsonb_build_object(
    'id', v_project.id,
    'tenant_id', v_project.tenant_id,
    'project_code', v_project.project_code,
    'name', v_project.name,
    'description', v_project.description,
    'client_name', v_project.client_name,
    'status', v_project.status,
    'currency', v_project.currency,
    'budget', v_project.budget,
    'funding_model', v_project.funding_model,
    'start_date', v_project.start_date,
    'end_date', v_project.end_date,
    'created_at', v_project.created_at,
    'version', v_project.version
  );
end;
$$;
alter function rpc_private.create_project(uuid, text, text, text, text, numeric, text, text, date, date, uuid, uuid) owner to m2_projects_owner;
create or replace function public.create_project(
  p_tenant_id uuid,
  p_project_code text,
  p_name text,
  p_description text default null,
  p_client_name text default null,
  p_budget numeric default 0,
  p_currency text default 'USD',
  p_funding_model text default 'client_funded',
  p_start_date date default null,
  p_end_date date default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.create_project(
    p_tenant_id, p_project_code, p_name, p_description, p_client_name,
    p_budget, p_currency, p_funding_model, p_start_date, p_end_date,
    p_request_id, p_correlation_id
  );
end;
$$;
--------------------------------------------------------------------------------
-- 5.4 update_project
--------------------------------------------------------------------------------
create or replace function rpc_private.update_project(
  p_tenant_id uuid,
  p_project_id uuid,
  p_name text default null,
  p_description text default null,
  p_client_name text default null,
  p_budget numeric default null,
  p_status text default null,
  p_start_date date default null,
  p_end_date date default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_project record;
  v_audit_id uuid;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'projects.manage') then
    raise exception 'forbidden: caller lacks projects.manage permission' using errcode = '42501';
  end if;

  update projects.projects
  set
    name = coalesce(btrim(p_name), name),
    description = coalesce(p_description, description),
    client_name = coalesce(btrim(p_client_name), client_name),
    budget = coalesce(p_budget, budget),
    status = coalesce(p_status, status),
    start_date = coalesce(p_start_date, start_date),
    end_date = coalesce(p_end_date, end_date),
    updated_at = clock_timestamp(),
    updated_by = v_user.user_id,
    version = version + 1
  where tenant_id = p_tenant_id and id = p_project_id
  returning * into v_project;

  if v_project.id is null then
    perform set_config('response.status', '404', true);
    raise exception 'project not found' using errcode = 'P0002';
  end if;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'project.updated', 'project', v_project.id::text, 'succeeded',
    jsonb_build_object('name', v_project.name, 'status', v_project.status, 'budget', v_project.budget)
  );

  return jsonb_build_object(
    'id', v_project.id,
    'tenant_id', v_project.tenant_id,
    'project_code', v_project.project_code,
    'name', v_project.name,
    'description', v_project.description,
    'client_name', v_project.client_name,
    'status', v_project.status,
    'currency', v_project.currency,
    'budget', v_project.budget,
    'funding_model', v_project.funding_model,
    'start_date', v_project.start_date,
    'end_date', v_project.end_date,
    'updated_at', v_project.updated_at,
    'version', v_project.version
  );
end;
$$;
alter function rpc_private.update_project(uuid, uuid, text, text, text, numeric, text, date, date, uuid, uuid) owner to m2_projects_owner;
create or replace function public.update_project(
  p_tenant_id uuid,
  p_project_id uuid,
  p_name text default null,
  p_description text default null,
  p_client_name text default null,
  p_budget numeric default null,
  p_status text default null,
  p_start_date date default null,
  p_end_date date default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.update_project(
    p_tenant_id, p_project_id, p_name, p_description, p_client_name,
    p_budget, p_status, p_start_date, p_end_date, p_request_id, p_correlation_id
  );
end;
$$;
--------------------------------------------------------------------------------
-- 5.5 list_sites
--------------------------------------------------------------------------------
create or replace function rpc_private.list_sites(
  p_tenant_id uuid,
  p_project_id uuid
) returns jsonb
language plpgsql security definer stable set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_sites jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'projects.read') then
    raise exception 'forbidden: caller lacks projects.read permission' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', s.id,
      'tenant_id', s.tenant_id,
      'project_id', s.project_id,
      'site_code', s.site_code,
      'name', s.name,
      'address', s.address,
      'status', s.status,
      'created_at', s.created_at,
      'tasks_count', (select count(*) from projects.tasks t where t.tenant_id = s.tenant_id and t.site_id = s.id),
      'daily_reports_count', (select count(*) from projects.daily_progress d where d.tenant_id = s.tenant_id and d.site_id = s.id)
    ) order by s.site_code asc
  ), '[]'::jsonb)
  into v_sites
  from projects.sites s
  where s.tenant_id = p_tenant_id and s.project_id = p_project_id;

  return v_sites;
end;
$$;
alter function rpc_private.list_sites(uuid, uuid) owner to m2_projects_owner;
create or replace function public.list_sites(
  p_tenant_id uuid,
  p_project_id uuid
) returns jsonb
language plpgsql security invoker stable set search_path = ''
as $$
begin
  return rpc_private.list_sites(p_tenant_id, p_project_id);
end;
$$;
--------------------------------------------------------------------------------
-- 5.6 create_site
--------------------------------------------------------------------------------
create or replace function rpc_private.create_site(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_code text,
  p_name text,
  p_address text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_site record;
  v_audit_id uuid;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'sites.manage') then
    raise exception 'forbidden: caller lacks sites.manage permission' using errcode = '42501';
  end if;

  -- Ensure project exists in tenant
  if not exists (select 1 from projects.projects where tenant_id = p_tenant_id and id = p_project_id) then
    perform set_config('response.status', '404', true);
    raise exception 'project not found in tenant' using errcode = 'P0002';
  end if;

  if exists (select 1 from projects.sites where tenant_id = p_tenant_id and project_id = p_project_id and site_code = p_site_code) then
    perform set_config('response.status', '409', true);
    raise exception 'site code % already exists for this project', p_site_code using errcode = '23505';
  end if;

  insert into projects.sites (
    tenant_id, project_id, site_code, name, address, created_by, updated_by
  ) values (
    p_tenant_id, p_project_id, upper(btrim(p_site_code)), btrim(p_name), btrim(p_address), v_user.user_id, v_user.user_id
  )
  returning * into v_site;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'site.created', 'site', v_site.id::text, 'succeeded',
    jsonb_build_object('project_id', p_project_id, 'site_code', v_site.site_code, 'name', v_site.name)
  );

  perform set_config('response.status', '201', true);
  return jsonb_build_object(
    'id', v_site.id,
    'tenant_id', v_site.tenant_id,
    'project_id', v_site.project_id,
    'site_code', v_site.site_code,
    'name', v_site.name,
    'address', v_site.address,
    'status', v_site.status,
    'created_at', v_site.created_at
  );
end;
$$;
alter function rpc_private.create_site(uuid, uuid, text, text, text, uuid, uuid) owner to m2_projects_owner;
create or replace function public.create_site(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_code text,
  p_name text,
  p_address text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.create_site(p_tenant_id, p_project_id, p_site_code, p_name, p_address, p_request_id, p_correlation_id);
end;
$$;
--------------------------------------------------------------------------------
-- 5.7 update_site
--------------------------------------------------------------------------------
create or replace function rpc_private.update_site(
  p_tenant_id uuid,
  p_site_id uuid,
  p_name text default null,
  p_address text default null,
  p_status text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_site record;
  v_audit_id uuid;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'sites.manage') then
    raise exception 'forbidden: caller lacks sites.manage permission' using errcode = '42501';
  end if;

  update projects.sites
  set
    name = coalesce(btrim(p_name), name),
    address = coalesce(btrim(p_address), address),
    status = coalesce(p_status, status),
    updated_at = clock_timestamp(),
    updated_by = v_user.user_id,
    version = version + 1
  where tenant_id = p_tenant_id and id = p_site_id
  returning * into v_site;

  if v_site.id is null then
    perform set_config('response.status', '404', true);
    raise exception 'site not found' using errcode = 'P0002';
  end if;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'site.updated', 'site', v_site.id::text, 'succeeded',
    jsonb_build_object('name', v_site.name, 'status', v_site.status)
  );

  return jsonb_build_object(
    'id', v_site.id,
    'tenant_id', v_site.tenant_id,
    'project_id', v_site.project_id,
    'site_code', v_site.site_code,
    'name', v_site.name,
    'address', v_site.address,
    'status', v_site.status,
    'updated_at', v_site.updated_at
  );
end;
$$;
alter function rpc_private.update_site(uuid, uuid, text, text, text, uuid, uuid) owner to m2_projects_owner;
create or replace function public.update_site(
  p_tenant_id uuid,
  p_site_id uuid,
  p_name text default null,
  p_address text default null,
  p_status text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.update_site(p_tenant_id, p_site_id, p_name, p_address, p_status, p_request_id, p_correlation_id);
end;
$$;
--------------------------------------------------------------------------------
-- 5.8 list_project_members
--------------------------------------------------------------------------------
create or replace function rpc_private.list_project_members(
  p_tenant_id uuid,
  p_project_id uuid
) returns jsonb
language plpgsql security definer stable set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_members jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'projects.read') then
    raise exception 'forbidden: caller lacks projects.read permission' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', pm.id,
      'tenant_id', pm.tenant_id,
      'project_id', pm.project_id,
      'membership_id', pm.membership_id,
      'user_id', m.user_id,
      'email', i.primary_email,
      'project_role', pm.project_role,
      'status', pm.status,
      'assigned_at', pm.assigned_at
    ) order by pm.assigned_at asc
  ), '[]'::jsonb)
  into v_members
  from projects.project_members pm
  join iam.memberships m on (m.tenant_id, m.id) = (pm.tenant_id, pm.membership_id)
  join iam.identity_refs i on i.user_id = m.user_id
  where pm.tenant_id = p_tenant_id and pm.project_id = p_project_id and pm.status = 'active';

  return v_members;
end;
$$;
alter function rpc_private.list_project_members(uuid, uuid) owner to m2_projects_owner;
create or replace function public.list_project_members(
  p_tenant_id uuid,
  p_project_id uuid
) returns jsonb
language plpgsql security invoker stable set search_path = ''
as $$
begin
  return rpc_private.list_project_members(p_tenant_id, p_project_id);
end;
$$;
--------------------------------------------------------------------------------
-- 5.9 assign_project_member
--------------------------------------------------------------------------------
create or replace function rpc_private.assign_project_member(
  p_tenant_id uuid,
  p_project_id uuid,
  p_membership_id uuid,
  p_project_role text,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_pm record;
  v_audit_id uuid;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'team.manage') then
    raise exception 'forbidden: caller lacks team.manage permission' using errcode = '42501';
  end if;

  -- Verify project exists
  if not exists (select 1 from projects.projects where tenant_id = p_tenant_id and id = p_project_id) then
    perform set_config('response.status', '404', true);
    raise exception 'project not found in tenant' using errcode = 'P0002';
  end if;

  -- Verify target membership belongs to tenant and is active
  if not exists (select 1 from iam.memberships where tenant_id = p_tenant_id and id = p_membership_id and state = 'active') then
    perform set_config('response.status', '404', true);
    raise exception 'active tenant membership not found' using errcode = 'P0002';
  end if;

  insert into projects.project_members (
    tenant_id, project_id, membership_id, project_role, assigned_by, status
  ) values (
    p_tenant_id, p_project_id, p_membership_id, p_project_role, v_user.user_id, 'active'
  )
  on conflict (tenant_id, project_id, membership_id) do update set
    project_role = excluded.project_role,
    status = 'active',
    assigned_by = v_user.user_id,
    assigned_at = clock_timestamp()
  returning * into v_pm;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'project_member.assigned', 'project_member', v_pm.id::text, 'succeeded',
    jsonb_build_object('project_id', p_project_id, 'membership_id', p_membership_id, 'project_role', p_project_role)
  );

  return jsonb_build_object(
    'id', v_pm.id,
    'tenant_id', v_pm.tenant_id,
    'project_id', v_pm.project_id,
    'membership_id', v_pm.membership_id,
    'project_role', v_pm.project_role,
    'status', v_pm.status,
    'assigned_at', v_pm.assigned_at
  );
end;
$$;
alter function rpc_private.assign_project_member(uuid, uuid, uuid, text, uuid, uuid) owner to m2_projects_owner;
create or replace function public.assign_project_member(
  p_tenant_id uuid,
  p_project_id uuid,
  p_membership_id uuid,
  p_project_role text,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.assign_project_member(p_tenant_id, p_project_id, p_membership_id, p_project_role, p_request_id, p_correlation_id);
end;
$$;
--------------------------------------------------------------------------------
-- 5.10 release_project_member
--------------------------------------------------------------------------------
create or replace function rpc_private.release_project_member(
  p_tenant_id uuid,
  p_project_id uuid,
  p_membership_id uuid,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_pm record;
  v_audit_id uuid;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'team.manage') then
    raise exception 'forbidden: caller lacks team.manage permission' using errcode = '42501';
  end if;

  update projects.project_members
  set status = 'released'
  where tenant_id = p_tenant_id and project_id = p_project_id and membership_id = p_membership_id and status = 'active'
  returning * into v_pm;

  if v_pm.id is null then
    perform set_config('response.status', '404', true);
    raise exception 'active project assignment not found' using errcode = 'P0002';
  end if;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'project_member.released', 'project_member', v_pm.id::text, 'succeeded',
    jsonb_build_object('project_id', p_project_id, 'membership_id', p_membership_id)
  );

  return jsonb_build_object(
    'id', v_pm.id,
    'tenant_id', v_pm.tenant_id,
    'project_id', v_pm.project_id,
    'membership_id', v_pm.membership_id,
    'status', v_pm.status
  );
end;
$$;
alter function rpc_private.release_project_member(uuid, uuid, uuid, uuid, uuid) owner to m2_projects_owner;
create or replace function public.release_project_member(
  p_tenant_id uuid,
  p_project_id uuid,
  p_membership_id uuid,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.release_project_member(p_tenant_id, p_project_id, p_membership_id, p_request_id, p_correlation_id);
end;
$$;
--------------------------------------------------------------------------------
-- 5.11 list_tasks
--------------------------------------------------------------------------------
create or replace function rpc_private.list_tasks(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_status text default null
) returns jsonb
language plpgsql security definer stable set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_tasks jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'projects.read') then
    raise exception 'forbidden: caller lacks projects.read permission' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', t.id,
      'tenant_id', t.tenant_id,
      'project_id', t.project_id,
      'site_id', t.site_id,
      'site_name', s.name,
      'task_code', t.task_code,
      'title', t.title,
      'description', t.description,
      'status', t.status,
      'priority', t.priority,
      'progress_percent', t.progress_percent,
      'due_date', t.due_date,
      'assigned_to', t.assigned_to,
      'assigned_email', i.primary_email,
      'created_at', t.created_at,
      'updated_at', t.updated_at
    ) order by
        case t.priority when 'critical' then 1 when 'high' then 2 when 'medium' then 3 else 4 end,
        t.due_date asc nulls last,
        t.created_at desc
  ), '[]'::jsonb)
  into v_tasks
  from projects.tasks t
  left join projects.sites s on (s.tenant_id, s.id) = (t.tenant_id, t.site_id)
  left join iam.memberships m on (m.tenant_id, m.id) = (t.tenant_id, t.assigned_to)
  left join iam.identity_refs i on i.user_id = m.user_id
  where t.tenant_id = p_tenant_id
    and t.project_id = p_project_id
    and (p_site_id is null or t.site_id = p_site_id)
    and (p_status is null or t.status = p_status);

  return v_tasks;
end;
$$;
alter function rpc_private.list_tasks(uuid, uuid, uuid, text) owner to m2_projects_owner;
create or replace function public.list_tasks(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_status text default null
) returns jsonb
language plpgsql security invoker stable set search_path = ''
as $$
begin
  return rpc_private.list_tasks(p_tenant_id, p_project_id, p_site_id, p_status);
end;
$$;
--------------------------------------------------------------------------------
-- 5.12 create_task
--------------------------------------------------------------------------------
create or replace function rpc_private.create_task(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_task_code text default null,
  p_title text default null,
  p_description text default null,
  p_priority text default 'medium',
  p_due_date date default null,
  p_assigned_to uuid default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_task record;
  v_code text;
  v_seq integer;
  v_audit_id uuid;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'tasks.manage') then
    raise exception 'forbidden: caller lacks tasks.manage permission' using errcode = '42501';
  end if;

  if p_title is null or char_length(btrim(p_title)) < 1 then
    raise exception 'task title is required' using errcode = '22023';
  end if;

  -- Verify project exists
  if not exists (select 1 from projects.projects where tenant_id = p_tenant_id and id = p_project_id) then
    perform set_config('response.status', '404', true);
    raise exception 'project not found in tenant' using errcode = 'P0002';
  end if;

  -- Verify site if provided
  if p_site_id is not null and not exists (select 1 from projects.sites where tenant_id = p_tenant_id and id = p_site_id and project_id = p_project_id) then
    perform set_config('response.status', '404', true);
    raise exception 'site not found in project' using errcode = 'P0002';
  end if;

  -- Auto-generate task_code if omitted
  if p_task_code is null or btrim(p_task_code) = '' then
    select count(*) + 1 into v_seq from projects.tasks where tenant_id = p_tenant_id and project_id = p_project_id;
    v_code := 'TSK-' || lpad(v_seq::text, 3, '0');
  else
    v_code := upper(btrim(p_task_code));
  end if;

  if exists (select 1 from projects.tasks where tenant_id = p_tenant_id and project_id = p_project_id and task_code = v_code) then
    perform set_config('response.status', '409', true);
    raise exception 'task code % already exists in project', v_code using errcode = '23505';
  end if;

  insert into projects.tasks (
    tenant_id, project_id, site_id, task_code, title, description,
    priority, due_date, assigned_to, created_by, updated_by
  ) values (
    p_tenant_id, p_project_id, p_site_id, v_code, btrim(p_title), p_description,
    coalesce(p_priority, 'medium'), p_due_date, p_assigned_to, v_user.user_id, v_user.user_id
  )
  returning * into v_task;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'task.created', 'task', v_task.id::text, 'succeeded',
    jsonb_build_object('project_id', p_project_id, 'task_code', v_task.task_code, 'title', v_task.title)
  );

  perform set_config('response.status', '201', true);
  return jsonb_build_object(
    'id', v_task.id,
    'tenant_id', v_task.tenant_id,
    'project_id', v_task.project_id,
    'site_id', v_task.site_id,
    'task_code', v_task.task_code,
    'title', v_task.title,
    'description', v_task.description,
    'status', v_task.status,
    'priority', v_task.priority,
    'progress_percent', v_task.progress_percent,
    'due_date', v_task.due_date,
    'assigned_to', v_task.assigned_to,
    'created_at', v_task.created_at
  );
end;
$$;
alter function rpc_private.create_task(uuid, uuid, uuid, text, text, text, text, date, uuid, uuid, uuid) owner to m2_projects_owner;
create or replace function public.create_task(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_task_code text default null,
  p_title text default null,
  p_description text default null,
  p_priority text default 'medium',
  p_due_date date default null,
  p_assigned_to uuid default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.create_task(
    p_tenant_id, p_project_id, p_site_id, p_task_code, p_title,
    p_description, p_priority, p_due_date, p_assigned_to, p_request_id, p_correlation_id
  );
end;
$$;
--------------------------------------------------------------------------------
-- 5.13 update_task_progress
--------------------------------------------------------------------------------
create or replace function rpc_private.update_task_progress(
  p_tenant_id uuid,
  p_task_id uuid,
  p_status text,
  p_progress_percent integer default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_task record;
  v_progress integer;
  v_audit_id uuid;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'tasks.manage') then
    raise exception 'forbidden: caller lacks tasks.manage permission' using errcode = '42501';
  end if;

  if p_status not in ('todo', 'in_progress', 'review', 'done', 'blocked', 'cancelled') then
    raise exception 'invalid task status %', p_status using errcode = '22023';
  end if;

  if p_progress_percent is not null then
    v_progress := p_progress_percent;
  elsif p_status = 'done' then
    v_progress := 100;
  elsif p_status = 'todo' then
    v_progress := 0;
  else
    select progress_percent into v_progress from projects.tasks where tenant_id = p_tenant_id and id = p_task_id;
  end if;

  update projects.tasks
  set
    status = p_status,
    progress_percent = v_progress,
    updated_at = clock_timestamp(),
    updated_by = v_user.user_id,
    version = version + 1
  where tenant_id = p_tenant_id and id = p_task_id
  returning * into v_task;

  if v_task.id is null then
    perform set_config('response.status', '404', true);
    raise exception 'task not found' using errcode = 'P0002';
  end if;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'task.progress_updated', 'task', v_task.id::text, 'succeeded',
    jsonb_build_object('status', v_task.status, 'progress_percent', v_task.progress_percent)
  );

  return jsonb_build_object(
    'id', v_task.id,
    'tenant_id', v_task.tenant_id,
    'project_id', v_task.project_id,
    'task_code', v_task.task_code,
    'title', v_task.title,
    'status', v_task.status,
    'progress_percent', v_task.progress_percent,
    'updated_at', v_task.updated_at
  );
end;
$$;
alter function rpc_private.update_task_progress(uuid, uuid, text, integer, uuid, uuid) owner to m2_projects_owner;
create or replace function public.update_task_progress(
  p_tenant_id uuid,
  p_task_id uuid,
  p_status text,
  p_progress_percent integer default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.update_task_progress(p_tenant_id, p_task_id, p_status, p_progress_percent, p_request_id, p_correlation_id);
end;
$$;
--------------------------------------------------------------------------------
-- 5.14 list_daily_progress
--------------------------------------------------------------------------------
create or replace function rpc_private.list_daily_progress(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null
) returns jsonb
language plpgsql security definer stable set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_reports jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'projects.read') then
    raise exception 'forbidden: caller lacks projects.read permission' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', d.id,
      'tenant_id', d.tenant_id,
      'project_id', d.project_id,
      'site_id', d.site_id,
      'site_name', s.name,
      'report_date', d.report_date,
      'summary', d.summary,
      'work_performed', d.work_performed,
      'weather_condition', d.weather_condition,
      'workers_count', d.workers_count,
      'blockers', d.blockers,
      'status', d.status,
      'submitted_by', d.submitted_by,
      'submitted_by_email', sub_i.primary_email,
      'reviewed_by', d.reviewed_by,
      'reviewed_by_email', rev_i.primary_email,
      'reviewed_at', d.reviewed_at,
      'created_at', d.created_at
    ) order by d.report_date desc, d.created_at desc
  ), '[]'::jsonb)
  into v_reports
  from projects.daily_progress d
  left join projects.sites s on (s.tenant_id, s.id) = (d.tenant_id, d.site_id)
  left join iam.identity_refs sub_i on sub_i.user_id = d.submitted_by
  left join iam.identity_refs rev_i on rev_i.user_id = d.reviewed_by
  where d.tenant_id = p_tenant_id
    and d.project_id = p_project_id
    and (p_site_id is null or d.site_id = p_site_id);

  return v_reports;
end;
$$;
alter function rpc_private.list_daily_progress(uuid, uuid, uuid) owner to m2_projects_owner;
create or replace function public.list_daily_progress(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null
) returns jsonb
language plpgsql security invoker stable set search_path = ''
as $$
begin
  return rpc_private.list_daily_progress(p_tenant_id, p_project_id, p_site_id);
end;
$$;
--------------------------------------------------------------------------------
-- 5.15 submit_daily_progress
--------------------------------------------------------------------------------
create or replace function rpc_private.submit_daily_progress(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_report_date date default null,
  p_summary text default null,
  p_work_performed text default null,
  p_weather_condition text default null,
  p_workers_count integer default 0,
  p_blockers text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_report record;
  v_audit_id uuid;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'progress.create') then
    raise exception 'forbidden: caller lacks progress.create permission' using errcode = '42501';
  end if;

  if p_summary is null or char_length(btrim(p_summary)) < 1 then
    raise exception 'daily progress summary is required' using errcode = '22023';
  end if;

  -- Verify project exists
  if not exists (select 1 from projects.projects where tenant_id = p_tenant_id and id = p_project_id) then
    perform set_config('response.status', '404', true);
    raise exception 'project not found in tenant' using errcode = 'P0002';
  end if;

  -- Verify site if provided
  if p_site_id is not null and not exists (select 1 from projects.sites where tenant_id = p_tenant_id and id = p_site_id and project_id = p_project_id) then
    perform set_config('response.status', '404', true);
    raise exception 'site not found in project' using errcode = 'P0002';
  end if;

  insert into projects.daily_progress (
    tenant_id, project_id, site_id, report_date, summary, work_performed,
    weather_condition, workers_count, blockers, status, submitted_by, updated_by
  ) values (
    p_tenant_id, p_project_id, p_site_id, coalesce(p_report_date, current_date),
    btrim(p_summary), p_work_performed, p_weather_condition, coalesce(p_workers_count, 0),
    p_blockers, 'submitted', v_user.user_id, v_user.user_id
  )
  returning * into v_report;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'daily_progress.submitted', 'daily_progress', v_report.id::text, 'succeeded',
    jsonb_build_object('project_id', p_project_id, 'report_date', v_report.report_date, 'summary', v_report.summary)
  );

  perform set_config('response.status', '201', true);
  return jsonb_build_object(
    'id', v_report.id,
    'tenant_id', v_report.tenant_id,
    'project_id', v_report.project_id,
    'site_id', v_report.site_id,
    'report_date', v_report.report_date,
    'summary', v_report.summary,
    'work_performed', v_report.work_performed,
    'weather_condition', v_report.weather_condition,
    'workers_count', v_report.workers_count,
    'blockers', v_report.blockers,
    'status', v_report.status,
    'created_at', v_report.created_at
  );
end;
$$;
alter function rpc_private.submit_daily_progress(uuid, uuid, uuid, date, text, text, text, integer, text, uuid, uuid) owner to m2_projects_owner;
create or replace function public.submit_daily_progress(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_report_date date default null,
  p_summary text default null,
  p_work_performed text default null,
  p_weather_condition text default null,
  p_workers_count integer default 0,
  p_blockers text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.submit_daily_progress(
    p_tenant_id, p_project_id, p_site_id, p_report_date, p_summary,
    p_work_performed, p_weather_condition, p_workers_count, p_blockers,
    p_request_id, p_correlation_id
  );
end;
$$;
--------------------------------------------------------------------------------
-- 5.16 review_daily_progress
--------------------------------------------------------------------------------
create or replace function rpc_private.review_daily_progress(
  p_tenant_id uuid,
  p_report_id uuid,
  p_status text,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_report record;
  v_audit_id uuid;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'progress.review') then
    raise exception 'forbidden: caller lacks progress.review permission' using errcode = '42501';
  end if;

  if p_status not in ('reviewed', 'approved') then
    raise exception 'status must be reviewed or approved' using errcode = '22023';
  end if;

  update projects.daily_progress
  set
    status = p_status,
    reviewed_by = v_user.user_id,
    reviewed_at = clock_timestamp(),
    updated_at = clock_timestamp(),
    updated_by = v_user.user_id
  where tenant_id = p_tenant_id and id = p_report_id
  returning * into v_report;

  if v_report.id is null then
    perform set_config('response.status', '404', true);
    raise exception 'daily progress report not found' using errcode = 'P0002';
  end if;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'daily_progress.reviewed', 'daily_progress', v_report.id::text, 'succeeded',
    jsonb_build_object('status', v_report.status, 'reviewed_at', v_report.reviewed_at)
  );

  return jsonb_build_object(
    'id', v_report.id,
    'tenant_id', v_report.tenant_id,
    'project_id', v_report.project_id,
    'status', v_report.status,
    'reviewed_by', v_report.reviewed_by,
    'reviewed_at', v_report.reviewed_at
  );
end;
$$;
alter function rpc_private.review_daily_progress(uuid, uuid, text, uuid, uuid) owner to m2_projects_owner;
create or replace function public.review_daily_progress(
  p_tenant_id uuid,
  p_report_id uuid,
  p_status text,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.review_daily_progress(p_tenant_id, p_report_id, p_status, p_request_id, p_correlation_id);
end;
$$;
--------------------------------------------------------------------------------
-- 6. Grants on Functions
--------------------------------------------------------------------------------
revoke all on function rpc_private.list_projects(uuid, text) from public, anon, authenticated;
revoke all on function rpc_private.get_project(uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.create_project(uuid, text, text, text, text, numeric, text, text, date, date, uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.update_project(uuid, uuid, text, text, text, numeric, text, date, date, uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.list_sites(uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.create_site(uuid, uuid, text, text, text, uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.update_site(uuid, uuid, text, text, text, uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.list_project_members(uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.assign_project_member(uuid, uuid, uuid, text, uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.release_project_member(uuid, uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.list_tasks(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function rpc_private.create_task(uuid, uuid, uuid, text, text, text, text, date, uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.update_task_progress(uuid, uuid, text, integer, uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.list_daily_progress(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.submit_daily_progress(uuid, uuid, uuid, date, text, text, text, integer, text, uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.review_daily_progress(uuid, uuid, text, uuid, uuid) from public, anon, authenticated;
grant execute on function rpc_private.list_projects(uuid, text) to authenticated;
grant execute on function rpc_private.get_project(uuid, uuid) to authenticated;
grant execute on function rpc_private.create_project(uuid, text, text, text, text, numeric, text, text, date, date, uuid, uuid) to authenticated;
grant execute on function rpc_private.update_project(uuid, uuid, text, text, text, numeric, text, date, date, uuid, uuid) to authenticated;
grant execute on function rpc_private.list_sites(uuid, uuid) to authenticated;
grant execute on function rpc_private.create_site(uuid, uuid, text, text, text, uuid, uuid) to authenticated;
grant execute on function rpc_private.update_site(uuid, uuid, text, text, text, uuid, uuid) to authenticated;
grant execute on function rpc_private.list_project_members(uuid, uuid) to authenticated;
grant execute on function rpc_private.assign_project_member(uuid, uuid, uuid, text, uuid, uuid) to authenticated;
grant execute on function rpc_private.release_project_member(uuid, uuid, uuid, uuid, uuid) to authenticated;
grant execute on function rpc_private.list_tasks(uuid, uuid, uuid, text) to authenticated;
grant execute on function rpc_private.create_task(uuid, uuid, uuid, text, text, text, text, date, uuid, uuid, uuid) to authenticated;
grant execute on function rpc_private.update_task_progress(uuid, uuid, text, integer, uuid, uuid) to authenticated;
grant execute on function rpc_private.list_daily_progress(uuid, uuid, uuid) to authenticated;
grant execute on function rpc_private.submit_daily_progress(uuid, uuid, uuid, date, text, text, text, integer, text, uuid, uuid) to authenticated;
grant execute on function rpc_private.review_daily_progress(uuid, uuid, text, uuid, uuid) to authenticated;
grant execute on function public.list_projects(uuid, text) to authenticated;
grant execute on function public.get_project(uuid, uuid) to authenticated;
grant execute on function public.create_project(uuid, text, text, text, text, numeric, text, text, date, date, uuid, uuid) to authenticated;
grant execute on function public.update_project(uuid, uuid, text, text, text, numeric, text, date, date, uuid, uuid) to authenticated;
grant execute on function public.list_sites(uuid, uuid) to authenticated;
grant execute on function public.create_site(uuid, uuid, text, text, text, uuid, uuid) to authenticated;
grant execute on function public.update_site(uuid, uuid, text, text, text, uuid, uuid) to authenticated;
grant execute on function public.list_project_members(uuid, uuid) to authenticated;
grant execute on function public.assign_project_member(uuid, uuid, uuid, text, uuid, uuid) to authenticated;
grant execute on function public.release_project_member(uuid, uuid, uuid, uuid, uuid) to authenticated;
grant execute on function public.list_tasks(uuid, uuid, uuid, text) to authenticated;
grant execute on function public.create_task(uuid, uuid, uuid, text, text, text, text, date, uuid, uuid, uuid) to authenticated;
grant execute on function public.update_task_progress(uuid, uuid, text, integer, uuid, uuid) to authenticated;
grant execute on function public.list_daily_progress(uuid, uuid, uuid) to authenticated;
grant execute on function public.submit_daily_progress(uuid, uuid, uuid, date, text, text, text, integer, text, uuid, uuid) to authenticated;
grant execute on function public.review_daily_progress(uuid, uuid, text, uuid, uuid) to authenticated;
revoke m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner, m1_config_owner, m2_projects_owner from postgres;
