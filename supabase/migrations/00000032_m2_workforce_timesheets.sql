-- Exported unchanged from the live migration history: 202610150032 m2_workforce_timesheets.
-- Migration 0032: M2-005 Workforce & Timesheets
-- Schema: workforce
-- Owner: m2_workforce_owner
-- Implements: Personnel Register, Skills & Certifications, Project/Site Assignments,
-- Daily Attendance Register (Muster Roll), Timesheets, Overtime Tracking, and Labour Cost Rollups.

-- 1. Create Module Owner Role
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'm2_workforce_owner') then
    create role m2_workforce_owner with nologin noinherit;
  end if;
end $$;
grant m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner, m1_config_owner, m2_projects_owner, m2_procurement_owner, m2_inventory_owner, m2_equipment_owner, m2_workforce_owner to postgres;
-- 2. Create Schema
create schema if not exists workforce authorization m2_workforce_owner;
revoke all on schema workforce from public, anon, authenticated;
grant create, usage on schema workforce to postgres, m2_workforce_owner;
grant usage on schema workforce to authenticated, service_role, anon;
grant usage, create on schema rpc_private to m2_workforce_owner;
grant usage on schema security, platform, iam, operations, projects, extensions to m2_workforce_owner;
grant execute on function security.current_user_id() to m2_workforce_owner;
grant execute on function security.active_membership_id(uuid) to m2_workforce_owner;
grant execute on function security.has_permission(uuid, text) to m2_workforce_owner;
grant execute on function security.gateway_uid() to m2_workforce_owner;
grant execute on function security.gateway_jwt() to m2_workforce_owner;
grant execute on function security.gateway_verified_identity() to m2_workforce_owner;
grant select on platform.tenants to m2_workforce_owner;
grant select, insert, update on iam.identity_refs to m2_workforce_owner;
grant select on iam.memberships, iam.membership_roles, iam.roles, iam.permissions, iam.role_permissions to m2_workforce_owner;
grant select on projects.projects, projects.sites, projects.tasks to m2_workforce_owner;
grant select, insert on operations.audit_events, operations.outbox_events to m2_workforce_owner;
grant usage on schema workforce to m1_operations_owner, m2_projects_owner;
-- Cross-Schema RLS policies for m2_workforce_owner
create policy workforce_owner_projects on projects.projects
  for select to m2_workforce_owner using (true);
create policy workforce_owner_sites on projects.sites
  for select to m2_workforce_owner using (true);
create policy workforce_owner_tasks on projects.tasks
  for select to m2_workforce_owner using (true);
create policy workforce_owner_memberships on iam.memberships
  for select to m2_workforce_owner using (true);
create policy workforce_owner_identity_refs on iam.identity_refs
  for select to m2_workforce_owner using (true);
create policy workforce_owner_tenants on platform.tenants
  for select to m2_workforce_owner using (true);
create policy workforce_owner_audit_events on operations.audit_events
  for all to m2_workforce_owner using (true) with check (true);
create policy workforce_owner_outbox_events on operations.outbox_events
  for all to m2_workforce_owner using (true) with check (true);
-- 3. Register Module in Registry
insert into platform.module_definitions (key, display_name, description, classification, maturity, is_user_visible)
values (
  'workforce',
  'Workforce & Timesheets',
  'Track site workers, daily muster roll attendance, certified trades, timesheets, and labour cost rollups',
  'optional',
  'm2',
  true
)
on conflict (key) do update set
  display_name = excluded.display_name,
  description = excluded.description;
insert into platform.module_dependencies (module_key, depends_on_module_key, dependency_kind)
values ('workforce', 'projects', 'runtime')
on conflict do nothing;
-- 4. Tables in Schema workforce

-- 4.1 Workers Register
create table if not exists workforce.workers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  worker_number text not null,
  first_name text not null,
  last_name text not null,
  trade_category text not null,
  employment_type text not null default 'direct_hire' check (employment_type in ('direct_hire', 'subcontract', 'agency')),
  hourly_rate numeric(12,2) not null check (hourly_rate >= 0),
  daily_rate numeric(12,2) default 0.00 check (daily_rate >= 0),
  currency text not null default 'USD',
  national_id text,
  phone text,
  email text,
  status text not null default 'active' check (status in ('active', 'inactive', 'suspended')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),

  constraint uq_worker_number unique (tenant_id, worker_number),
  constraint uq_worker_tenant_id unique (tenant_id, id),
  constraint fk_worker_tenant foreign key (tenant_id) references platform.tenants(id) on delete cascade
);
alter table workforce.workers owner to m2_workforce_owner;
alter table workforce.workers enable row level security;
alter table workforce.workers force row level security;
create policy workforce_owner_workers on workforce.workers to m2_workforce_owner using (true) with check (true);
-- 4.2 Certifications & Inductions
create table if not exists workforce.certifications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  worker_id uuid not null,
  name text not null,
  certificate_number text,
  issuing_authority text,
  issued_at date not null,
  expires_at date,
  verified boolean not null default false,
  verified_by_user_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),

  constraint fk_cert_worker foreign key (tenant_id, worker_id) references workforce.workers(tenant_id, id) on delete cascade,
  constraint fk_cert_tenant foreign key (tenant_id) references platform.tenants(id) on delete cascade
);
alter table workforce.certifications owner to m2_workforce_owner;
alter table workforce.certifications enable row level security;
alter table workforce.certifications force row level security;
create policy workforce_owner_certifications on workforce.certifications to m2_workforce_owner using (true) with check (true);
-- 4.3 Project & Site Assignments
create table if not exists workforce.project_assignments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  worker_id uuid not null,
  project_id uuid not null,
  site_id uuid,
  role_on_site text not null,
  effective_from date not null default current_date,
  effective_to date,
  status text not null default 'active' check (status in ('active', 'released', 'transferred')),
  assigned_by_user_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),

  constraint fk_assign_worker foreign key (tenant_id, worker_id) references workforce.workers(tenant_id, id) on delete cascade,
  constraint fk_assign_project foreign key (tenant_id, project_id) references projects.projects(tenant_id, id) on delete cascade,
  constraint fk_assign_site foreign key (tenant_id, site_id) references projects.sites(tenant_id, id) on delete set null
);
alter table workforce.project_assignments owner to m2_workforce_owner;
alter table workforce.project_assignments enable row level security;
alter table workforce.project_assignments force row level security;
create policy workforce_owner_assignments on workforce.project_assignments to m2_workforce_owner using (true) with check (true);
-- 4.4 Daily Attendance Register (Muster Roll)
create table if not exists workforce.daily_attendance (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  worker_id uuid not null,
  project_id uuid not null,
  site_id uuid not null,
  date date not null,
  status text not null default 'present' check (status in ('present', 'half_day', 'absent', 'leave', 'rest_day')),
  check_in_time timestamptz,
  check_out_time timestamptz,
  recorded_by_user_id uuid not null,
  notes text,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),

  constraint uq_attendance_worker_date unique (tenant_id, worker_id, date),
  constraint fk_attend_worker foreign key (tenant_id, worker_id) references workforce.workers(tenant_id, id) on delete cascade,
  constraint fk_attend_project foreign key (tenant_id, project_id) references projects.projects(tenant_id, id) on delete cascade,
  constraint fk_attend_site foreign key (tenant_id, site_id) references projects.sites(tenant_id, id) on delete cascade
);
alter table workforce.daily_attendance owner to m2_workforce_owner;
alter table workforce.daily_attendance enable row level security;
alter table workforce.daily_attendance force row level security;
create policy workforce_owner_attendance on workforce.daily_attendance to m2_workforce_owner using (true) with check (true);
-- 4.5 Timesheets
create table if not exists workforce.timesheets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  worker_id uuid not null,
  project_id uuid not null,
  site_id uuid not null,
  period_start_date date not null,
  period_end_date date not null,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'rejected')),
  total_regular_hours numeric(8,2) not null default 0.00 check (total_regular_hours >= 0),
  total_overtime_hours numeric(8,2) not null default 0.00 check (total_overtime_hours >= 0),
  total_double_time_hours numeric(8,2) not null default 0.00 check (total_double_time_hours >= 0),
  total_hours numeric(8,2) not null default 0.00 check (total_hours >= 0),
  total_labour_cost numeric(14,2) not null default 0.00 check (total_labour_cost >= 0),
  submitted_by_user_id uuid,
  submitted_at timestamptz,
  approved_by_user_id uuid,
  approved_at timestamptz,
  rejection_reason text,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),

  constraint fk_ts_worker foreign key (tenant_id, worker_id) references workforce.workers(tenant_id, id) on delete cascade,
  constraint fk_ts_project foreign key (tenant_id, project_id) references projects.projects(tenant_id, id) on delete cascade,
  constraint fk_ts_site foreign key (tenant_id, site_id) references projects.sites(tenant_id, id) on delete cascade
);
alter table workforce.timesheets owner to m2_workforce_owner;
alter table workforce.timesheets enable row level security;
alter table workforce.timesheets force row level security;
create policy workforce_owner_timesheets on workforce.timesheets to m2_workforce_owner using (true) with check (true);
-- 4.6 Timesheet Entries
create table if not exists workforce.timesheet_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  timesheet_id uuid not null references workforce.timesheets(id) on delete cascade,
  date date not null,
  task_id uuid,
  regular_hours numeric(5,2) not null default 0.00 check (regular_hours >= 0),
  overtime_hours numeric(5,2) not null default 0.00 check (overtime_hours >= 0),
  double_time_hours numeric(5,2) not null default 0.00 check (double_time_hours >= 0),
  hourly_rate numeric(12,2) not null check (hourly_rate >= 0),
  entry_labour_cost numeric(14,2) not null default 0.00 check (entry_labour_cost >= 0),
  description text,
  created_at timestamptz not null default clock_timestamp(),

  constraint fk_entry_task foreign key (tenant_id, task_id) references projects.tasks(tenant_id, id) on delete set null
);
alter table workforce.timesheet_entries owner to m2_workforce_owner;
alter table workforce.timesheet_entries enable row level security;
alter table workforce.timesheet_entries force row level security;
create policy workforce_owner_entries on workforce.timesheet_entries to m2_workforce_owner using (true) with check (true);
-- Indexes for performance
create index if not exists idx_workers_tenant_trade on workforce.workers(tenant_id, trade_category);
create index if not exists idx_workers_tenant_status on workforce.workers(tenant_id, status);
create index if not exists idx_certs_worker on workforce.certifications(tenant_id, worker_id);
create index if not exists idx_assign_worker on workforce.project_assignments(tenant_id, worker_id);
create index if not exists idx_assign_project on workforce.project_assignments(tenant_id, project_id);
create index if not exists idx_attend_site_date on workforce.daily_attendance(tenant_id, site_id, date);
create index if not exists idx_ts_worker_status on workforce.timesheets(tenant_id, worker_id, status);
create index if not exists idx_ts_project on workforce.timesheets(tenant_id, project_id);
create index if not exists idx_ts_entries_ts on workforce.timesheet_entries(tenant_id, timesheet_id);
-- 5. IAM Permissions
insert into iam.permissions (key, domain, description, risk_level, assignable_to_tenant_roles)
values
  ('workforce.read', 'workforce', 'View workers register, certifications, attendance muster roll, and timesheets', 'low', true),
  ('workforce.manage', 'workforce', 'Register workers, add certifications, and assign workers to projects and sites', 'medium', true),
  ('workforce.log_timesheet', 'workforce', 'Record daily site attendance and submit timesheets', 'low', true),
  ('workforce.approve_timesheet', 'workforce', 'Approve or reject submitted timesheets and authorize labour costs', 'high', true)
on conflict (key) do nothing;
insert into iam.role_permissions (tenant_id, role_id, permission_key, created_by)
select r.tenant_id, r.id, p.key, r.created_by
from iam.roles r
cross join iam.permissions p
where (r.is_owner_role = true or r.name in ('Owner', 'Tenant Admin', 'Administrator')) and r.state = 'active'
  and p.key in (
    'workforce.read',
    'workforce.manage',
    'workforce.log_timesheet',
    'workforce.approve_timesheet'
  )
on conflict (tenant_id, role_id, permission_key) do nothing;
insert into iam.role_permissions (tenant_id, role_id, permission_key, created_by)
select r.tenant_id, r.id, p.key, r.created_by
from iam.roles r
cross join iam.permissions p
where r.name = 'Standard Member' and r.state = 'active'
  and p.key in (
    'workforce.read',
    'workforce.log_timesheet'
  )
on conflict (tenant_id, role_id, permission_key) do nothing;
-- 6. SECURITY DEFINER RPC Functions

-- 6.1 Register Worker
create or replace function rpc_private.create_worker(
  p_tenant_id uuid,
  p_worker_number text,
  p_first_name text,
  p_last_name text,
  p_trade_category text,
  p_employment_type text default 'direct_hire',
  p_hourly_rate numeric default 0.00,
  p_daily_rate numeric default 0.00,
  p_currency text default 'USD',
  p_national_id text default null,
  p_phone text default null,
  p_email text default null,
  p_status text default 'active',
  p_metadata jsonb default '{}'::jsonb,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language plpgsql
security definer
set search_path = workforce, platform, iam, operations, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_membership_id uuid;
  v_worker_id uuid;
  v_result jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'Active membership in tenant % required', p_tenant_id using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'workforce.manage') then
    raise exception 'Permission workforce.manage required' using errcode = '42501';
  end if;

  if trim(coalesce(p_worker_number, '')) = '' then
    raise exception 'Worker number cannot be empty' using errcode = '22023';
  end if;

  if trim(coalesce(p_first_name, '')) = '' or trim(coalesce(p_last_name, '')) = '' then
    raise exception 'First and last name cannot be empty' using errcode = '22023';
  end if;

  if trim(coalesce(p_trade_category, '')) = '' then
    raise exception 'Trade category cannot be empty' using errcode = '22023';
  end if;

  if p_hourly_rate < 0 or coalesce(p_daily_rate, 0) < 0 then
    raise exception 'Rates cannot be negative' using errcode = '22023';
  end if;

  insert into workforce.workers (
    tenant_id, worker_number, first_name, last_name, trade_category,
    employment_type, hourly_rate, daily_rate, currency, national_id,
    phone, email, status, metadata
  )
  values (
    p_tenant_id, trim(p_worker_number), trim(p_first_name), trim(p_last_name), trim(p_trade_category),
    coalesce(p_employment_type, 'direct_hire'), p_hourly_rate, coalesce(p_daily_rate, 0.00), coalesce(p_currency, 'USD'),
    trim(p_national_id), trim(p_phone), trim(p_email), coalesce(p_status, 'active'), coalesce(p_metadata, '{}'::jsonb)
  )
  returning id into v_worker_id;

  insert into operations.audit_events (
    id, tenant_id, actor_id, event_type, aggregate_type, aggregate_id, payload, request_id, correlation_id
  )
  values (
    gen_random_uuid(), p_tenant_id, v_user_id, 'worker_created', 'worker', v_worker_id,
    jsonb_build_object(
      'worker_id', v_worker_id,
      'worker_number', p_worker_number,
      'name', trim(p_first_name) || ' ' || trim(p_last_name),
      'trade_category', p_trade_category,
      'hourly_rate', p_hourly_rate
    ),
    coalesce(p_request_id, gen_random_uuid()),
    coalesce(p_correlation_id, gen_random_uuid())
  );

  select jsonb_build_object(
    'id', w.id,
    'tenant_id', w.tenant_id,
    'worker_number', w.worker_number,
    'first_name', w.first_name,
    'last_name', w.last_name,
    'trade_category', w.trade_category,
    'employment_type', w.employment_type,
    'hourly_rate', w.hourly_rate,
    'daily_rate', w.daily_rate,
    'currency', w.currency,
    'status', w.status,
    'created_at', w.created_at
  ) into v_result
  from workforce.workers w
  where w.id = v_worker_id;

  return v_result;
end;
$$;
alter function rpc_private.create_worker owner to m2_workforce_owner;
grant execute on function rpc_private.create_worker to authenticated, service_role;
-- 6.2 Record Worker Certification
create or replace function rpc_private.create_worker_certification(
  p_tenant_id uuid,
  p_worker_id uuid,
  p_name text,
  p_certificate_number text default null,
  p_issuing_authority text default null,
  p_issued_at date default current_date,
  p_expires_at date default null,
  p_verified boolean default false,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language plpgsql
security definer
set search_path = workforce, platform, iam, operations, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_cert_id uuid;
  v_result jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'workforce.manage') then
    raise exception 'Permission workforce.manage required' using errcode = '42501';
  end if;

  if not exists (select 1 from workforce.workers where tenant_id = p_tenant_id and id = p_worker_id) then
    raise exception 'Worker % not found in tenant %', p_worker_id, p_tenant_id using errcode = '22023';
  end if;

  if trim(coalesce(p_name, '')) = '' then
    raise exception 'Certification name cannot be empty' using errcode = '22023';
  end if;

  insert into workforce.certifications (
    tenant_id, worker_id, name, certificate_number, issuing_authority,
    issued_at, expires_at, verified, verified_by_user_id
  )
  values (
    p_tenant_id, p_worker_id, trim(p_name), trim(p_certificate_number), trim(p_issuing_authority),
    coalesce(p_issued_at, current_date), p_expires_at, coalesce(p_verified, false),
    case when p_verified then v_user_id else null end
  )
  returning id into v_cert_id;

  insert into operations.audit_events (
    id, tenant_id, actor_id, event_type, aggregate_type, aggregate_id, payload, request_id, correlation_id
  )
  values (
    gen_random_uuid(), p_tenant_id, v_user_id, 'worker_certification_added', 'worker_certification', v_cert_id,
    jsonb_build_object(
      'cert_id', v_cert_id,
      'worker_id', p_worker_id,
      'name', p_name,
      'verified', p_verified
    ),
    coalesce(p_request_id, gen_random_uuid()),
    coalesce(p_correlation_id, gen_random_uuid())
  );

  select jsonb_build_object(
    'id', c.id,
    'tenant_id', c.tenant_id,
    'worker_id', c.worker_id,
    'name', c.name,
    'certificate_number', c.certificate_number,
    'issuing_authority', c.issuing_authority,
    'issued_at', c.issued_at,
    'expires_at', c.expires_at,
    'verified', c.verified
  ) into v_result
  from workforce.certifications c
  where c.id = v_cert_id;

  return v_result;
end;
$$;
alter function rpc_private.create_worker_certification owner to m2_workforce_owner;
grant execute on function rpc_private.create_worker_certification to authenticated, service_role;
-- 6.3 Assign Worker to Project
create or replace function rpc_private.assign_worker_to_project(
  p_tenant_id uuid,
  p_worker_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_role_on_site text default 'General Labourer',
  p_effective_from date default current_date,
  p_effective_to date default null,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language plpgsql
security definer
set search_path = workforce, projects, platform, iam, operations, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_assignment_id uuid;
  v_result jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'workforce.manage') then
    raise exception 'Permission workforce.manage required' using errcode = '42501';
  end if;

  if not exists (select 1 from workforce.workers where tenant_id = p_tenant_id and id = p_worker_id) then
    raise exception 'Worker % not found in tenant %', p_worker_id, p_tenant_id using errcode = '22023';
  end if;

  if not exists (select 1 from projects.projects where tenant_id = p_tenant_id and id = p_project_id) then
    raise exception 'Project % not found in tenant %', p_project_id, p_tenant_id using errcode = '22023';
  end if;

  if p_site_id is not null and not exists (
    select 1 from projects.sites where tenant_id = p_tenant_id and project_id = p_project_id and id = p_site_id
  ) then
    raise exception 'Site % does not belong to project %', p_site_id, p_project_id using errcode = '22023';
  end if;

  insert into workforce.project_assignments (
    tenant_id, worker_id, project_id, site_id, role_on_site,
    effective_from, effective_to, status, assigned_by_user_id
  )
  values (
    p_tenant_id, p_worker_id, p_project_id, p_site_id, coalesce(trim(p_role_on_site), 'General Labourer'),
    coalesce(p_effective_from, current_date), p_effective_to, 'active', v_user_id
  )
  returning id into v_assignment_id;

  insert into operations.audit_events (
    id, tenant_id, actor_id, event_type, aggregate_type, aggregate_id, payload, request_id, correlation_id
  )
  values (
    gen_random_uuid(), p_tenant_id, v_user_id, 'worker_assigned', 'project_assignment', v_assignment_id,
    jsonb_build_object(
      'assignment_id', v_assignment_id,
      'worker_id', p_worker_id,
      'project_id', p_project_id,
      'site_id', p_site_id,
      'role_on_site', p_role_on_site
    ),
    coalesce(p_request_id, gen_random_uuid()),
    coalesce(p_correlation_id, gen_random_uuid())
  );

  select jsonb_build_object(
    'id', a.id,
    'tenant_id', a.tenant_id,
    'worker_id', a.worker_id,
    'project_id', a.project_id,
    'site_id', a.site_id,
    'role_on_site', a.role_on_site,
    'effective_from', a.effective_from,
    'status', a.status
  ) into v_result
  from workforce.project_assignments a
  where a.id = v_assignment_id;

  return v_result;
end;
$$;
alter function rpc_private.assign_worker_to_project owner to m2_workforce_owner;
grant execute on function rpc_private.assign_worker_to_project to authenticated, service_role;
-- 6.4 Record Daily Site Attendance (Muster Roll)
create or replace function rpc_private.record_daily_attendance(
  p_tenant_id uuid,
  p_worker_id uuid,
  p_project_id uuid,
  p_site_id uuid,
  p_date date,
  p_status text default 'present',
  p_check_in_time timestamptz default null,
  p_check_out_time timestamptz default null,
  p_notes text default null,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language plpgsql
security definer
set search_path = workforce, projects, platform, iam, operations, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_attendance_id uuid;
  v_result jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not (security.has_permission(p_tenant_id, 'workforce.log_timesheet') or security.has_permission(p_tenant_id, 'workforce.manage')) then
    raise exception 'Permission workforce.log_timesheet or workforce.manage required' using errcode = '42501';
  end if;

  if not exists (select 1 from workforce.workers where tenant_id = p_tenant_id and id = p_worker_id) then
    raise exception 'Worker % not found in tenant %', p_worker_id, p_tenant_id using errcode = '22023';
  end if;

  if not exists (select 1 from projects.projects where tenant_id = p_tenant_id and id = p_project_id) then
    raise exception 'Project % not found in tenant %', p_project_id, p_tenant_id using errcode = '22023';
  end if;

  if not exists (select 1 from projects.sites where tenant_id = p_tenant_id and project_id = p_project_id and id = p_site_id) then
    raise exception 'Site % does not belong to project %', p_site_id, p_project_id using errcode = '22023';
  end if;

  if p_date is null then
    raise exception 'Attendance date is required' using errcode = '22023';
  end if;

  insert into workforce.daily_attendance (
    tenant_id, worker_id, project_id, site_id, date, status,
    check_in_time, check_out_time, recorded_by_user_id, notes, updated_at
  )
  values (
    p_tenant_id, p_worker_id, p_project_id, p_site_id, p_date, coalesce(p_status, 'present'),
    p_check_in_time, p_check_out_time, v_user_id, trim(p_notes), clock_timestamp()
  )
  on conflict (tenant_id, worker_id, date)
  do update set
    project_id = excluded.project_id,
    site_id = excluded.site_id,
    status = excluded.status,
    check_in_time = coalesce(excluded.check_in_time, workforce.daily_attendance.check_in_time),
    check_out_time = coalesce(excluded.check_out_time, workforce.daily_attendance.check_out_time),
    notes = coalesce(excluded.notes, workforce.daily_attendance.notes),
    recorded_by_user_id = excluded.recorded_by_user_id,
    updated_at = clock_timestamp()
  returning id into v_attendance_id;

  insert into operations.audit_events (
    id, tenant_id, actor_id, event_type, aggregate_type, aggregate_id, payload, request_id, correlation_id
  )
  values (
    gen_random_uuid(), p_tenant_id, v_user_id, 'attendance_recorded', 'daily_attendance', v_attendance_id,
    jsonb_build_object(
      'attendance_id', v_attendance_id,
      'worker_id', p_worker_id,
      'site_id', p_site_id,
      'date', p_date,
      'status', coalesce(p_status, 'present')
    ),
    coalesce(p_request_id, gen_random_uuid()),
    coalesce(p_correlation_id, gen_random_uuid())
  );

  select jsonb_build_object(
    'id', a.id,
    'tenant_id', a.tenant_id,
    'worker_id', a.worker_id,
    'project_id', a.project_id,
    'site_id', a.site_id,
    'date', a.date,
    'status', a.status,
    'check_in_time', a.check_in_time,
    'check_out_time', a.check_out_time,
    'notes', a.notes
  ) into v_result
  from workforce.daily_attendance a
  where a.id = v_attendance_id;

  return v_result;
end;
$$;
alter function rpc_private.record_daily_attendance owner to m2_workforce_owner;
grant execute on function rpc_private.record_daily_attendance to authenticated, service_role;
-- 6.5 Submit Timesheet with Entries and Cost Calculation
create or replace function rpc_private.submit_timesheet(
  p_tenant_id uuid,
  p_worker_id uuid,
  p_project_id uuid,
  p_site_id uuid,
  p_period_start_date date,
  p_period_end_date date,
  p_entries jsonb,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language plpgsql
security definer
set search_path = workforce, projects, platform, iam, operations, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_worker_rate numeric(12,2);
  v_timesheet_id uuid;
  v_entry jsonb;
  v_entry_date date;
  v_task_id uuid;
  v_reg_hours numeric(5,2);
  v_ot_hours numeric(5,2);
  v_dt_hours numeric(5,2);
  v_entry_cost numeric(14,2);
  v_tot_reg numeric(8,2) := 0.00;
  v_tot_ot numeric(8,2) := 0.00;
  v_tot_dt numeric(8,2) := 0.00;
  v_tot_hours numeric(8,2) := 0.00;
  v_tot_cost numeric(14,2) := 0.00;
  v_result jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not (security.has_permission(p_tenant_id, 'workforce.log_timesheet') or security.has_permission(p_tenant_id, 'workforce.manage')) then
    raise exception 'Permission workforce.log_timesheet or workforce.manage required' using errcode = '42501';
  end if;

  -- Validate worker
  select hourly_rate into v_worker_rate
  from workforce.workers
  where tenant_id = p_tenant_id and id = p_worker_id;

  if v_worker_rate is null then
    raise exception 'Worker % not found in tenant %', p_worker_id, p_tenant_id using errcode = '22023';
  end if;

  -- Validate project and site
  if not exists (select 1 from projects.projects where tenant_id = p_tenant_id and id = p_project_id) then
    raise exception 'Project % not found in tenant %', p_project_id, p_tenant_id using errcode = '22023';
  end if;

  if not exists (select 1 from projects.sites where tenant_id = p_tenant_id and project_id = p_project_id and id = p_site_id) then
    raise exception 'Site % does not belong to project %', p_site_id, p_project_id using errcode = '22023';
  end if;

  if p_period_start_date is null or p_period_end_date is null or p_period_end_date < p_period_start_date then
    raise exception 'Invalid timesheet period range' using errcode = '22023';
  end if;

  if p_entries is null or jsonb_array_length(p_entries) = 0 then
    raise exception 'Timesheet must contain at least one entry' using errcode = '22023';
  end if;

  -- Create parent timesheet record first
  insert into workforce.timesheets (
    tenant_id, worker_id, project_id, site_id,
    period_start_date, period_end_date, status,
    submitted_by_user_id, submitted_at
  )
  values (
    p_tenant_id, p_worker_id, p_project_id, p_site_id,
    p_period_start_date, p_period_end_date, 'submitted',
    v_user_id, clock_timestamp()
  )
  returning id into v_timesheet_id;

  -- Iterate and validate entries
  for v_entry in select * from jsonb_array_elements(p_entries)
  loop
    v_entry_date := (v_entry->>'date')::date;
    if v_entry_date is null or v_entry_date < p_period_start_date or v_entry_date > p_period_end_date then
      raise exception 'Entry date % is outside period range', v_entry->>'date' using errcode = '22023';
    end if;

    v_task_id := null;
    if (v_entry->>'task_id') is not null and trim(v_entry->>'task_id') <> '' then
      v_task_id := (v_entry->>'task_id')::uuid;
      if not exists (select 1 from projects.tasks where tenant_id = p_tenant_id and project_id = p_project_id and id = v_task_id) then
        raise exception 'Task % does not belong to project %', v_task_id, p_project_id using errcode = '22023';
      end if;
    end if;

    v_reg_hours := coalesce((v_entry->>'regular_hours')::numeric, 0.00);
    v_ot_hours := coalesce((v_entry->>'overtime_hours')::numeric, 0.00);
    v_dt_hours := coalesce((v_entry->>'double_time_hours')::numeric, 0.00);

    if v_reg_hours < 0 or v_ot_hours < 0 or v_dt_hours < 0 then
      raise exception 'Hours cannot be negative' using errcode = '22023';
    end if;

    if (v_reg_hours + v_ot_hours + v_dt_hours) > 24 then
      raise exception 'Total daily hours cannot exceed 24' using errcode = '22023';
    end if;

    -- Cost formula: regular * rate + OT * 1.5 * rate + DT * 2.0 * rate
    v_entry_cost := round(
      (v_reg_hours * v_worker_rate) +
      (v_ot_hours * v_worker_rate * 1.5) +
      (v_dt_hours * v_worker_rate * 2.0),
      2
    );

    v_tot_reg := v_tot_reg + v_reg_hours;
    v_tot_ot := v_tot_ot + v_ot_hours;
    v_tot_dt := v_tot_dt + v_dt_hours;
    v_tot_cost := v_tot_cost + v_entry_cost;

    insert into workforce.timesheet_entries (
      tenant_id, timesheet_id, date, task_id,
      regular_hours, overtime_hours, double_time_hours,
      hourly_rate, entry_labour_cost, description
    )
    values (
      p_tenant_id, v_timesheet_id, v_entry_date, v_task_id,
      v_reg_hours, v_ot_hours, v_dt_hours,
      v_worker_rate, v_entry_cost, trim(v_entry->>'description')
    );
  end loop;

  v_tot_hours := v_tot_reg + v_tot_ot + v_tot_dt;

  -- Update timesheet totals
  update workforce.timesheets
  set
    total_regular_hours = v_tot_reg,
    total_overtime_hours = v_tot_ot,
    total_double_time_hours = v_tot_dt,
    total_hours = v_tot_hours,
    total_labour_cost = v_tot_cost,
    updated_at = clock_timestamp()
  where id = v_timesheet_id;

  insert into operations.audit_events (
    id, tenant_id, actor_id, event_type, aggregate_type, aggregate_id, payload, request_id, correlation_id
  )
  values (
    gen_random_uuid(), p_tenant_id, v_user_id, 'timesheet_submitted', 'timesheet', v_timesheet_id,
    jsonb_build_object(
      'timesheet_id', v_timesheet_id,
      'worker_id', p_worker_id,
      'project_id', p_project_id,
      'total_hours', v_tot_hours,
      'total_labour_cost', v_tot_cost
    ),
    coalesce(p_request_id, gen_random_uuid()),
    coalesce(p_correlation_id, gen_random_uuid())
  );

  select jsonb_build_object(
    'id', t.id,
    'tenant_id', t.tenant_id,
    'worker_id', t.worker_id,
    'project_id', t.project_id,
    'site_id', t.site_id,
    'period_start_date', t.period_start_date,
    'period_end_date', t.period_end_date,
    'status', t.status,
    'total_regular_hours', t.total_regular_hours,
    'total_overtime_hours', t.total_overtime_hours,
    'total_double_time_hours', t.total_double_time_hours,
    'total_hours', t.total_hours,
    'total_labour_cost', t.total_labour_cost,
    'submitted_at', t.submitted_at
  ) into v_result
  from workforce.timesheets t
  where t.id = v_timesheet_id;

  return v_result;
end;
$$;
alter function rpc_private.submit_timesheet owner to m2_workforce_owner;
grant execute on function rpc_private.submit_timesheet to authenticated, service_role;
-- 6.6 Approve or Reject Timesheet
create or replace function rpc_private.approve_timesheet(
  p_tenant_id uuid,
  p_timesheet_id uuid,
  p_decision text,
  p_rejection_reason text default null,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language plpgsql
security definer
set search_path = workforce, platform, iam, operations, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_cur_status text;
  v_result jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'workforce.approve_timesheet') then
    raise exception 'Permission workforce.approve_timesheet required' using errcode = '42501';
  end if;

  select status into v_cur_status
  from workforce.timesheets
  where tenant_id = p_tenant_id and id = p_timesheet_id;

  if v_cur_status is null then
    raise exception 'Timesheet % not found in tenant %', p_timesheet_id, p_tenant_id using errcode = '22023';
  end if;

  if v_cur_status <> 'submitted' then
    raise exception 'Only submitted timesheets can be approved or rejected (current status: %)', v_cur_status using errcode = '22023';
  end if;

  if p_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected' using errcode = '22023';
  end if;

  if p_decision = 'rejected' and trim(coalesce(p_rejection_reason, '')) = '' then
    raise exception 'Rejection reason is required when rejecting timesheet' using errcode = '22023';
  end if;

  if p_decision = 'approved' then
    update workforce.timesheets
    set
      status = 'approved',
      approved_by_user_id = v_user_id,
      approved_at = clock_timestamp(),
      updated_at = clock_timestamp()
    where id = p_timesheet_id;
  else
    update workforce.timesheets
    set
      status = 'rejected',
      rejection_reason = trim(p_rejection_reason),
      updated_at = clock_timestamp()
    where id = p_timesheet_id;
  end if;

  insert into operations.audit_events (
    id, tenant_id, actor_id, event_type, aggregate_type, aggregate_id, payload, request_id, correlation_id
  )
  values (
    gen_random_uuid(), p_tenant_id, v_user_id, 'timesheet_' || p_decision, 'timesheet', p_timesheet_id,
    jsonb_build_object(
      'timesheet_id', p_timesheet_id,
      'decision', p_decision,
      'rejection_reason', p_rejection_reason
    ),
    coalesce(p_request_id, gen_random_uuid()),
    coalesce(p_correlation_id, gen_random_uuid())
  );

  select jsonb_build_object(
    'id', t.id,
    'tenant_id', t.tenant_id,
    'worker_id', t.worker_id,
    'project_id', t.project_id,
    'site_id', t.site_id,
    'status', t.status,
    'approved_at', t.approved_at,
    'rejection_reason', t.rejection_reason
  ) into v_result
  from workforce.timesheets t
  where t.id = p_timesheet_id;

  return v_result;
end;
$$;
alter function rpc_private.approve_timesheet owner to m2_workforce_owner;
grant execute on function rpc_private.approve_timesheet to authenticated, service_role;
-- 6.7 Get Labour Cost Summary
create or replace function rpc_private.get_workforce_labour_cost_summary(
  p_tenant_id uuid,
  p_project_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = workforce, projects, platform, iam, operations, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_tot_hours numeric(12,2) := 0;
  v_tot_cost numeric(14,2) := 0;
  v_trade_breakdown jsonb;
  v_site_breakdown jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'workforce.read') then
    raise exception 'Permission workforce.read required' using errcode = '42501';
  end if;

  select
    coalesce(sum(t.total_hours), 0.00),
    coalesce(sum(t.total_labour_cost), 0.00)
  into v_tot_hours, v_tot_cost
  from workforce.timesheets t
  where t.tenant_id = p_tenant_id
    and t.status = 'approved'
    and (p_project_id is null or t.project_id = p_project_id);

  select coalesce(jsonb_agg(sub), '[]'::jsonb) into v_trade_breakdown
  from (
    select
      w.trade_category,
      count(distinct t.id) as timesheet_count,
      sum(t.total_hours) as total_hours,
      sum(t.total_labour_cost) as total_cost
    from workforce.timesheets t
    join workforce.workers w on w.id = t.worker_id and w.tenant_id = t.tenant_id
    where t.tenant_id = p_tenant_id
      and t.status = 'approved'
      and (p_project_id is null or t.project_id = p_project_id)
    group by w.trade_category
  ) sub;

  select coalesce(jsonb_agg(sub), '[]'::jsonb) into v_site_breakdown
  from (
    select
      s.id as site_id,
      s.name as site_name,
      sum(t.total_hours) as total_hours,
      sum(t.total_labour_cost) as total_cost
    from workforce.timesheets t
    join projects.sites s on s.id = t.site_id and s.tenant_id = t.tenant_id
    where t.tenant_id = p_tenant_id
      and t.status = 'approved'
      and (p_project_id is null or t.project_id = p_project_id)
    group by s.id, s.name
  ) sub;

  return jsonb_build_object(
    'total_approved_hours', v_tot_hours,
    'total_labour_cost', v_tot_cost,
    'trades', v_trade_breakdown,
    'sites', v_site_breakdown
  );
end;
$$;
alter function rpc_private.get_workforce_labour_cost_summary owner to m2_workforce_owner;
grant execute on function rpc_private.get_workforce_labour_cost_summary to authenticated, service_role;
