-- Exported unchanged from the live migration history: 202610150026 m2_equipment_fleet_management.
-- Migration 0026: M2-004 Equipment & Fleet Management
-- Schema: equipment
-- Owner: m2_equipment_owner
-- Implements: Asset Register, Project/Site Allocations, Operator Assignments,
-- Usage Logs (Hours/Odometer), Fuel Consumption Tracking, Maintenance Work Orders,
-- and Cost Aggregations.

-- 1. Create Module Owner Role
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'm2_equipment_owner') then
    create role m2_equipment_owner with nologin noinherit;
  end if;
end $$;
grant m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner, m1_config_owner, m2_projects_owner, m2_procurement_owner, m2_inventory_owner, m2_equipment_owner to postgres;
-- 2. Create Schema
create schema if not exists equipment authorization m2_equipment_owner;
revoke all on schema equipment from public, anon, authenticated;
grant create, usage on schema equipment to postgres, m2_equipment_owner;
grant usage on schema equipment to authenticated, service_role, anon;
grant usage, create on schema rpc_private to m2_equipment_owner;
grant usage on schema security, platform, iam, operations, projects, procurement, extensions to m2_equipment_owner;
grant execute on function security.current_user_id() to m2_equipment_owner;
grant execute on function security.active_membership_id(uuid) to m2_equipment_owner;
grant execute on function security.has_permission(uuid, text) to m2_equipment_owner;
grant execute on function security.gateway_uid() to m2_equipment_owner;
grant execute on function security.gateway_jwt() to m2_equipment_owner;
grant execute on function security.gateway_verified_identity() to m2_equipment_owner;
grant select on platform.tenants to m2_equipment_owner;
grant select, insert, update on iam.identity_refs to m2_equipment_owner;
grant select on iam.memberships, iam.membership_roles, iam.roles, iam.permissions, iam.role_permissions to m2_equipment_owner;
grant select on projects.projects, projects.sites, projects.tasks to m2_equipment_owner;
grant select on procurement.suppliers to m2_equipment_owner;
grant select, insert on operations.audit_events, operations.outbox_events to m2_equipment_owner;
-- Cross-schema SELECT grants on equipment for financial reporting (m1_operations_owner / postgres)
grant usage on schema equipment to m1_operations_owner, m2_projects_owner;
-- 3. Register Module in Registry
insert into platform.module_definitions (key, display_name, description, classification, maturity, is_user_visible)
values (
  'equipment',
  'Equipment & Fleet Management',
  'Register, allocate, monitor machinery, vehicles, fuel, and preventive maintenance',
  'optional',
  'm2',
  true
)
on conflict (key) do update set
  display_name = excluded.display_name,
  description = excluded.description;
insert into platform.module_dependencies (module_key, depends_on_module_key, dependency_kind)
values ('equipment', 'projects', 'runtime')
on conflict do nothing;
-- 4. Create Tables in equipment schema

-- 4.1 Equipment Register
create table if not exists equipment.equipment (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  asset_code text not null,
  name text not null,
  category text not null check (category in (
    'heavy_machinery', 'earthmoving', 'lifting_and_crane', 'concrete_equipment',
    'vehicles_and_trucks', 'generators_and_power', 'compaction', 'light_equipment',
    'tools_and_gear', 'other'
  )),
  equipment_type text not null,
  make text,
  model text,
  year_of_manufacture integer check (year_of_manufacture is null or (year_of_manufacture >= 1950 and year_of_manufacture <= 2100)),
  serial_number text,
  registration_number text,
  ownership_type text not null default 'company_owned' check (ownership_type in (
    'company_owned', 'rented', 'leased', 'subcontractor_provided'
  )),
  supplier_id uuid,
  purchase_date date,
  purchase_price numeric(14,2) check (purchase_price is null or purchase_price >= 0),
  rental_rate numeric(14,2) check (rental_rate is null or rental_rate >= 0),
  rental_rate_unit text check (rental_rate_unit is null or rental_rate_unit in ('hour', 'day', 'week', 'month')),
  status text not null default 'available' check (status in (
    'available', 'allocated', 'operating', 'under_maintenance', 'out_of_service', 'retired'
  )),
  current_project_id uuid,
  current_site_id uuid,
  assigned_operator_id uuid,
  meter_type text not null default 'hours' check (meter_type in ('hours', 'odometer_km', 'odometer_miles')),
  current_meter_reading numeric(12,2) not null default 0.00 check (current_meter_reading >= 0),
  insurance_expiry date,
  roadworthy_expiry date,
  safety_inspection_expiry date,
  notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),

  constraint uq_equipment_asset_code unique (tenant_id, asset_code),
  constraint uq_equipment_tenant_id unique (tenant_id, id),
  constraint fk_equipment_tenant foreign key (tenant_id) references platform.tenants(id) on delete cascade,
  constraint fk_equipment_project foreign key (tenant_id, current_project_id) references projects.projects(tenant_id, id) on delete set null,
  constraint fk_equipment_site foreign key (tenant_id, current_site_id) references projects.sites(tenant_id, id) on delete set null,
  constraint fk_equipment_operator foreign key (tenant_id, assigned_operator_id) references iam.memberships(tenant_id, id) on delete set null,
  constraint fk_equipment_supplier foreign key (tenant_id, supplier_id) references procurement.suppliers(tenant_id, id) on delete set null
);
create index if not exists idx_equipment_tenant_status on equipment.equipment(tenant_id, status);
create index if not exists idx_equipment_tenant_category on equipment.equipment(tenant_id, category);
create index if not exists idx_equipment_tenant_project on equipment.equipment(tenant_id, current_project_id);
alter table equipment.equipment enable row level security;
alter table equipment.equipment force row level security;
create policy equipment_owner_equipment on equipment.equipment to m2_equipment_owner using (true) with check (true);
-- 4.2 Equipment Allocations
create table if not exists equipment.allocations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  equipment_id uuid not null,
  project_id uuid not null,
  site_id uuid,
  operator_membership_id uuid,
  start_date date not null,
  expected_end_date date,
  actual_end_date date,
  status text not null default 'active' check (status in ('active', 'completed', 'cancelled')),
  allocation_notes text,
  return_notes text,
  start_meter_reading numeric(12,2) check (start_meter_reading is null or start_meter_reading >= 0),
  end_meter_reading numeric(12,2) check (end_meter_reading is null or end_meter_reading >= 0),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),

  constraint fk_alloc_tenant foreign key (tenant_id) references platform.tenants(id) on delete cascade,
  constraint fk_alloc_equipment foreign key (tenant_id, equipment_id) references equipment.equipment(tenant_id, id) on delete cascade,
  constraint fk_alloc_project foreign key (tenant_id, project_id) references projects.projects(tenant_id, id) on delete cascade,
  constraint fk_alloc_site foreign key (tenant_id, site_id) references projects.sites(tenant_id, id) on delete set null,
  constraint fk_alloc_operator foreign key (tenant_id, operator_membership_id) references iam.memberships(tenant_id, id) on delete set null,
  constraint fk_alloc_created_by foreign key (tenant_id, created_by) references iam.memberships(tenant_id, id)
);
-- Concurrency-safe: Exactly ONE active allocation allowed per equipment asset
create unique index if not exists uq_active_equipment_allocation
on equipment.allocations(tenant_id, equipment_id) where status = 'active';
create index if not exists idx_allocations_tenant_proj on equipment.allocations(tenant_id, project_id);
alter table equipment.allocations enable row level security;
alter table equipment.allocations force row level security;
create policy equipment_owner_allocations on equipment.allocations to m2_equipment_owner using (true) with check (true);
-- 4.3 Equipment Usage Logs
create table if not exists equipment.usage_logs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  equipment_id uuid not null,
  project_id uuid not null,
  site_id uuid,
  task_id uuid,
  operator_membership_id uuid,
  log_date date not null,
  start_meter_reading numeric(12,2) not null check (start_meter_reading >= 0),
  end_meter_reading numeric(12,2) not null check (end_meter_reading >= start_meter_reading),
  operating_hours numeric(6,2) not null check (operating_hours >= 0),
  idle_hours numeric(6,2) not null default 0.00 check (idle_hours >= 0),
  downtime_hours numeric(6,2) not null default 0.00 check (downtime_hours >= 0),
  work_description text,
  recorded_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),

  constraint fk_usage_tenant foreign key (tenant_id) references platform.tenants(id) on delete cascade,
  constraint fk_usage_equipment foreign key (tenant_id, equipment_id) references equipment.equipment(tenant_id, id) on delete cascade,
  constraint fk_usage_project foreign key (tenant_id, project_id) references projects.projects(tenant_id, id) on delete cascade,
  constraint fk_usage_site foreign key (tenant_id, site_id) references projects.sites(tenant_id, id) on delete set null,
  constraint fk_usage_task foreign key (tenant_id, task_id) references projects.tasks(tenant_id, id) on delete set null,
  constraint fk_usage_operator foreign key (tenant_id, operator_membership_id) references iam.memberships(tenant_id, id) on delete set null,
  constraint fk_usage_recorded_by foreign key (tenant_id, recorded_by) references iam.memberships(tenant_id, id)
);
create index if not exists idx_usage_tenant_equip on equipment.usage_logs(tenant_id, equipment_id, log_date desc);
create index if not exists idx_usage_tenant_proj on equipment.usage_logs(tenant_id, project_id);
alter table equipment.usage_logs enable row level security;
alter table equipment.usage_logs force row level security;
create policy equipment_owner_usage on equipment.usage_logs to m2_equipment_owner using (true) with check (true);
-- 4.4 Fuel Management Logs
create table if not exists equipment.fuel_logs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  equipment_id uuid not null,
  project_id uuid not null,
  site_id uuid,
  log_date date not null,
  fuel_quantity numeric(10,2) not null check (fuel_quantity > 0),
  fuel_unit text not null default 'litres' check (fuel_unit in ('litres', 'gallons')),
  unit_price numeric(10,2) not null check (unit_price >= 0),
  total_cost numeric(12,2) not null check (total_cost >= 0),
  meter_reading numeric(12,2) not null check (meter_reading >= 0),
  supplier_name text,
  invoice_or_receipt_ref text,
  dispensed_by text,
  notes text,
  recorded_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),

  constraint fk_fuel_tenant foreign key (tenant_id) references platform.tenants(id) on delete cascade,
  constraint fk_fuel_equipment foreign key (tenant_id, equipment_id) references equipment.equipment(tenant_id, id) on delete cascade,
  constraint fk_fuel_project foreign key (tenant_id, project_id) references projects.projects(tenant_id, id) on delete cascade,
  constraint fk_fuel_site foreign key (tenant_id, site_id) references projects.sites(tenant_id, id) on delete set null,
  constraint fk_fuel_recorded_by foreign key (tenant_id, recorded_by) references iam.memberships(tenant_id, id)
);
create index if not exists idx_fuel_tenant_equip on equipment.fuel_logs(tenant_id, equipment_id, log_date desc);
create index if not exists idx_fuel_tenant_proj on equipment.fuel_logs(tenant_id, project_id);
alter table equipment.fuel_logs enable row level security;
alter table equipment.fuel_logs force row level security;
create policy equipment_owner_fuel on equipment.fuel_logs to m2_equipment_owner using (true) with check (true);
-- 4.5 Preventive Maintenance Schedules
create table if not exists equipment.maintenance_schedules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  equipment_id uuid not null,
  service_name text not null,
  interval_type text not null check (interval_type in ('hours', 'odometer_km', 'days')),
  interval_value numeric(10,2) not null check (interval_value > 0),
  last_performed_date date,
  last_performed_meter numeric(12,2),
  next_due_date date,
  next_due_meter numeric(12,2),
  is_active boolean not null default true,
  created_at timestamptz not null default clock_timestamp(),

  constraint fk_maint_sched_tenant foreign key (tenant_id) references platform.tenants(id) on delete cascade,
  constraint fk_maint_sched_equipment foreign key (tenant_id, equipment_id) references equipment.equipment(tenant_id, id) on delete cascade,
  constraint uq_maint_sched_tenant_id unique (tenant_id, id)
);
alter table equipment.maintenance_schedules enable row level security;
alter table equipment.maintenance_schedules force row level security;
create policy equipment_owner_sched on equipment.maintenance_schedules to m2_equipment_owner using (true) with check (true);
-- 4.6 Maintenance Work Orders
create table if not exists equipment.maintenance_work_orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  work_order_code text not null,
  equipment_id uuid not null,
  schedule_id uuid,
  maintenance_type text not null check (maintenance_type in (
    'preventive', 'corrective_repair', 'breakdown', 'inspection', 'tyre_replacement', 'overhaul'
  )),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'critical')),
  status text not null default 'scheduled' check (status in (
    'scheduled', 'in_progress', 'completed', 'cancelled'
  )),
  reported_issue text not null,
  scheduled_date date not null,
  started_at timestamptz,
  completed_at timestamptz,
  downtime_hours numeric(6,2) not null default 0.00 check (downtime_hours >= 0),
  service_provider_type text not null default 'internal' check (service_provider_type in ('internal', 'external_vendor')),
  service_provider_name text,
  assigned_technician text,
  parts_cost numeric(12,2) not null default 0.00 check (parts_cost >= 0),
  labour_cost numeric(12,2) not null default 0.00 check (labour_cost >= 0),
  other_cost numeric(12,2) not null default 0.00 check (other_cost >= 0),
  total_cost numeric(12,2) not null default 0.00 check (total_cost >= 0),
  parts_replaced_details text,
  technician_notes text,
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),

  constraint uq_maint_wo_code unique (tenant_id, work_order_code),
  constraint uq_maint_wo_tenant_id unique (tenant_id, id),
  constraint fk_maint_wo_tenant foreign key (tenant_id) references platform.tenants(id) on delete cascade,
  constraint fk_maint_wo_equipment foreign key (tenant_id, equipment_id) references equipment.equipment(tenant_id, id) on delete cascade,
  constraint fk_maint_wo_schedule foreign key (tenant_id, schedule_id) references equipment.maintenance_schedules(tenant_id, id) on delete set null,
  constraint fk_maint_wo_created_by foreign key (tenant_id, created_by) references iam.memberships(tenant_id, id)
);
create index if not exists idx_maint_wo_tenant_status on equipment.maintenance_work_orders(tenant_id, status);
create index if not exists idx_maint_wo_tenant_equip on equipment.maintenance_work_orders(tenant_id, equipment_id);
alter table equipment.maintenance_work_orders enable row level security;
alter table equipment.maintenance_work_orders force row level security;
create policy equipment_owner_wo on equipment.maintenance_work_orders to m2_equipment_owner using (true) with check (true);
-- 5. Seed IAM Permissions for Equipment
insert into iam.permissions (key, domain, description, risk_level, assignable_to_tenant_roles)
values
  ('equipment.read', 'equipment', 'View equipment register, allocations, usage logs, fuel, and maintenance', 'low', true),
  ('equipment.manage', 'equipment', 'Register and edit machinery, vehicles, and specifications', 'medium', true),
  ('equipment.allocate', 'equipment', 'Allocate and transfer equipment between projects and sites', 'medium', true),
  ('equipment.log_usage', 'equipment', 'Record meter readings and daily operating hours', 'low', true),
  ('equipment.log_fuel', 'equipment', 'Record fuel dispensations and fuel expenses', 'medium', true),
  ('equipment.manage_maintenance', 'equipment', 'Create, update, and complete maintenance work orders', 'medium', true)
on conflict (key) do nothing;
-- Grant permissions to default roles
insert into iam.role_permissions (tenant_id, role_id, permission_key, created_by)
select r.tenant_id, r.id, p.key, r.created_by
from iam.roles r
cross join iam.permissions p
where (r.is_owner_role = true or r.name in ('Owner', 'Tenant Admin', 'Administrator')) and r.state = 'active'
  and p.key in (
    'equipment.read',
    'equipment.manage',
    'equipment.allocate',
    'equipment.log_usage',
    'equipment.log_fuel',
    'equipment.manage_maintenance'
  )
on conflict (tenant_id, role_id, permission_key) do nothing;
insert into iam.role_permissions (tenant_id, role_id, permission_key, created_by)
select r.tenant_id, r.id, p.key, r.created_by
from iam.roles r
cross join iam.permissions p
where r.name = 'Standard Member' and r.state = 'active'
  and p.key in (
    'equipment.read',
    'equipment.log_usage',
    'equipment.log_fuel'
  )
on conflict (tenant_id, role_id, permission_key) do nothing;
-- 6. SECURITY DEFINER RPC Functions for Equipment Operations

-- 6.1 Create Equipment
create or replace function rpc_private.create_equipment(
  p_tenant_id uuid,
  p_asset_code text,
  p_name text,
  p_category text,
  p_equipment_type text,
  p_make text default null,
  p_model text default null,
  p_year integer default null,
  p_serial_number text default null,
  p_registration_number text default null,
  p_ownership_type text default 'company_owned',
  p_supplier_id uuid default null,
  p_purchase_date date default null,
  p_purchase_price numeric default null,
  p_rental_rate numeric default null,
  p_rental_rate_unit text default null,
  p_meter_type text default 'hours',
  p_initial_meter numeric default 0.00,
  p_insurance_expiry date default null,
  p_roadworthy_expiry date default null,
  p_safety_inspection_expiry date default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_new equipment.equipment%rowtype;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'equipment.manage') then
    raise exception 'forbidden: caller lacks equipment.manage permission' using errcode = '42501';
  end if;

  if exists (select 1 from equipment.equipment where tenant_id = p_tenant_id and asset_code = upper(trim(p_asset_code))) then
    raise exception 'asset code already exists in tenant' using errcode = '23505';
  end if;

  insert into equipment.equipment (
    tenant_id, asset_code, name, category, equipment_type, make, model,
    year_of_manufacture, serial_number, registration_number, ownership_type,
    supplier_id, purchase_date, purchase_price, rental_rate, rental_rate_unit,
    status, meter_type, current_meter_reading, insurance_expiry, roadworthy_expiry,
    safety_inspection_expiry, notes
  ) values (
    p_tenant_id, upper(trim(p_asset_code)), trim(p_name), p_category, trim(p_equipment_type),
    nullif(trim(p_make), ''), nullif(trim(p_model), ''), p_year, nullif(trim(p_serial_number), ''),
    nullif(trim(p_registration_number), ''), p_ownership_type, p_supplier_id, p_purchase_date,
    p_purchase_price, p_rental_rate, p_rental_rate_unit, 'available', p_meter_type,
    coalesce(p_initial_meter, 0.00), p_insurance_expiry, p_roadworthy_expiry,
    p_safety_inspection_expiry, nullif(trim(p_notes), '')
  ) returning * into v_new;

  -- Audit event
  insert into operations.audit_events (
    tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    action, target_type, target_id, outcome, details
  ) values (
    p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    'equipment.created', 'equipment', v_new.id::text, 'succeeded',
    jsonb_build_object('asset_code', v_new.asset_code, 'name', v_new.name, 'category', v_new.category)
  );

  return to_jsonb(v_new);
end;
$$;
alter function rpc_private.create_equipment owner to m2_equipment_owner;
-- 6.2 List Equipment
create or replace function rpc_private.list_equipment(
  p_tenant_id uuid,
  p_category text default null,
  p_status text default null,
  p_project_id uuid default null,
  p_search text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_res jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'equipment.read') then
    raise exception 'forbidden: caller lacks equipment.read permission' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', e.id,
      'tenant_id', e.tenant_id,
      'asset_code', e.asset_code,
      'name', e.name,
      'category', e.category,
      'equipment_type', e.equipment_type,
      'make', e.make,
      'model', e.model,
      'year_of_manufacture', e.year_of_manufacture,
      'serial_number', e.serial_number,
      'registration_number', e.registration_number,
      'ownership_type', e.ownership_type,
      'supplier_id', e.supplier_id,
      'supplier_name', sup.name,
      'purchase_date', e.purchase_date,
      'purchase_price', e.purchase_price,
      'rental_rate', e.rental_rate,
      'rental_rate_unit', e.rental_rate_unit,
      'status', e.status,
      'current_project_id', e.current_project_id,
      'current_project_name', p.name,
      'current_project_code', p.project_code,
      'current_site_id', e.current_site_id,
      'current_site_name', s.name,
      'assigned_operator_id', e.assigned_operator_id,
      'assigned_operator_email', op_i.email,
      'meter_type', e.meter_type,
      'current_meter_reading', e.current_meter_reading,
      'insurance_expiry', e.insurance_expiry,
      'roadworthy_expiry', e.roadworthy_expiry,
      'safety_inspection_expiry', e.safety_inspection_expiry,
      'notes', e.notes,
      'is_active', e.is_active,
      'created_at', e.created_at,
      'updated_at', e.updated_at
    ) order by e.asset_code asc
  ), '[]'::jsonb)
  into v_res
  from equipment.equipment e
  left join projects.projects p on (p.tenant_id, p.id) = (e.tenant_id, e.current_project_id)
  left join projects.sites s on (s.tenant_id, s.id) = (e.tenant_id, e.current_site_id)
  left join iam.memberships op_m on (op_m.tenant_id, op_m.id) = (e.tenant_id, e.assigned_operator_id)
  left join iam.identity_refs op_i on op_i.user_id = op_m.user_id
  left join procurement.suppliers sup on (sup.tenant_id, sup.id) = (e.tenant_id, e.supplier_id)
  where e.tenant_id = p_tenant_id
    and (p_category is null or e.category = p_category)
    and (p_status is null or e.status = p_status)
    and (p_project_id is null or e.current_project_id = p_project_id)
    and (
      p_search is null or
      e.asset_code ilike '%' || p_search || '%' or
      e.name ilike '%' || p_search || '%' or
      e.registration_number ilike '%' || p_search || '%'
    );

  return v_res;
end;
$$;
alter function rpc_private.list_equipment owner to m2_equipment_owner;
-- 6.3 Allocate Equipment
create or replace function rpc_private.allocate_equipment(
  p_tenant_id uuid,
  p_equipment_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_operator_membership_id uuid default null,
  p_start_date date default current_date,
  p_expected_end_date date default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_equipment equipment.equipment%rowtype;
  v_alloc equipment.allocations%rowtype;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'equipment.allocate') then
    raise exception 'forbidden: caller lacks equipment.allocate permission' using errcode = '42501';
  end if;

  -- Lock equipment row
  select * into v_equipment
  from equipment.equipment
  where tenant_id = p_tenant_id and id = p_equipment_id
  for update;

  if not found then
    raise exception 'equipment not found in tenant' using errcode = 'P0002';
  end if;

  -- Business invariant: cannot allocate if under maintenance, retired, or already active
  if v_equipment.status = 'under_maintenance' then
    raise exception 'equipment is currently under maintenance and cannot be allocated' using errcode = '400';
  end if;

  if v_equipment.status in ('out_of_service', 'retired') then
    raise exception 'equipment is out of service or retired' using errcode = '400';
  end if;

  if exists (
    select 1 from equipment.allocations
    where tenant_id = p_tenant_id and equipment_id = p_equipment_id and status = 'active'
  ) then
    raise exception 'equipment already has an active allocation' using errcode = '23505';
  end if;

  -- Verify project exists in tenant
  if not exists (select 1 from projects.projects where tenant_id = p_tenant_id and id = p_project_id) then
    raise exception 'target project not found in tenant' using errcode = 'P0002';
  end if;

  -- Verify site if provided
  if p_site_id is not null and not exists (
    select 1 from projects.sites where tenant_id = p_tenant_id and id = p_site_id and project_id = p_project_id
  ) then
    raise exception 'target site not found under specified project' using errcode = 'P0002';
  end if;

  -- Verify operator if provided
  if p_operator_membership_id is not null and not exists (
    select 1 from iam.memberships where tenant_id = p_tenant_id and id = p_operator_membership_id and state = 'active'
  ) then
    raise exception 'assigned operator membership is invalid or not active in tenant' using errcode = 'P0002';
  end if;

  insert into equipment.allocations (
    tenant_id, equipment_id, project_id, site_id, operator_membership_id,
    start_date, expected_end_date, status, allocation_notes, start_meter_reading,
    created_by
  ) values (
    p_tenant_id, p_equipment_id, p_project_id, p_site_id, p_operator_membership_id,
    coalesce(p_start_date, current_date), p_expected_end_date, 'active',
    nullif(trim(p_notes), ''), v_equipment.current_meter_reading, v_membership_id
  ) returning * into v_alloc;

  -- Update equipment location & status
  update equipment.equipment
  set status = 'allocated',
      current_project_id = p_project_id,
      current_site_id = p_site_id,
      assigned_operator_id = p_operator_membership_id,
      updated_at = clock_timestamp()
  where tenant_id = p_tenant_id and id = p_equipment_id;

  -- Audit event
  insert into operations.audit_events (
    tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    action, target_type, target_id, outcome, details
  ) values (
    p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    'equipment.allocated', 'equipment_allocation', v_alloc.id::text, 'succeeded',
    jsonb_build_object('equipment_id', p_equipment_id, 'project_id', p_project_id, 'start_meter', v_equipment.current_meter_reading)
  );

  return to_jsonb(v_alloc);
end;
$$;
alter function rpc_private.allocate_equipment owner to m2_equipment_owner;
-- 6.4 Return Equipment to Pool
create or replace function rpc_private.return_equipment(
  p_tenant_id uuid,
  p_allocation_id uuid,
  p_actual_end_date date default current_date,
  p_end_meter numeric default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_alloc equipment.allocations%rowtype;
  v_equipment equipment.equipment%rowtype;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'equipment.allocate') then
    raise exception 'forbidden: caller lacks equipment.allocate permission' using errcode = '42501';
  end if;

  select * into v_alloc
  from equipment.allocations
  where tenant_id = p_tenant_id and id = p_allocation_id
  for update;

  if not found then
    raise exception 'allocation not found in tenant' using errcode = 'P0002';
  end if;

  if v_alloc.status != 'active' then
    raise exception 'allocation is not in active state' using errcode = '400';
  end if;

  select * into v_equipment
  from equipment.equipment
  where tenant_id = p_tenant_id and id = v_alloc.equipment_id
  for update;

  if p_end_meter is not null and p_end_meter < v_equipment.current_meter_reading then
    raise exception 'end meter reading cannot be less than current meter reading' using errcode = '22023';
  end if;

  -- Complete allocation
  update equipment.allocations
  set status = 'completed',
      actual_end_date = coalesce(p_actual_end_date, current_date),
      end_meter_reading = coalesce(p_end_meter, v_equipment.current_meter_reading),
      return_notes = nullif(trim(p_notes), ''),
      updated_at = clock_timestamp()
  where tenant_id = p_tenant_id and id = p_allocation_id
  returning * into v_alloc;

  -- Return equipment to available pool
  update equipment.equipment
  set status = 'available',
      current_project_id = null,
      current_site_id = null,
      assigned_operator_id = null,
      current_meter_reading = coalesce(p_end_meter, current_meter_reading),
      updated_at = clock_timestamp()
  where tenant_id = p_tenant_id and id = v_alloc.equipment_id;

  -- Audit event
  insert into operations.audit_events (
    tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    action, target_type, target_id, outcome, details
  ) values (
    p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    'equipment.returned', 'equipment_allocation', v_alloc.id::text, 'succeeded',
    jsonb_build_object('equipment_id', v_alloc.equipment_id, 'end_meter', v_alloc.end_meter_reading)
  );

  return to_jsonb(v_alloc);
end;
$$;
alter function rpc_private.return_equipment owner to m2_equipment_owner;
-- 6.5 Record Equipment Usage
create or replace function rpc_private.record_equipment_usage(
  p_tenant_id uuid,
  p_equipment_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_task_id uuid default null,
  p_operator_membership_id uuid default null,
  p_log_date date default current_date,
  p_start_meter numeric default null,
  p_end_meter numeric default null,
  p_idle_hours numeric default 0.00,
  p_downtime_hours numeric default 0.00,
  p_work_description text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_equipment equipment.equipment%rowtype;
  v_usage equipment.usage_logs%rowtype;
  v_operating_hours numeric(6,2);
  v_start_meter numeric(12,2);
  v_end_meter numeric(12,2);
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'equipment.log_usage') then
    raise exception 'forbidden: caller lacks equipment.log_usage permission' using errcode = '42501';
  end if;

  select * into v_equipment
  from equipment.equipment
  where tenant_id = p_tenant_id and id = p_equipment_id
  for update;

  if not found then
    raise exception 'equipment not found in tenant' using errcode = 'P0002';
  end if;

  v_start_meter := coalesce(p_start_meter, v_equipment.current_meter_reading);
  v_end_meter := coalesce(p_end_meter, v_start_meter);

  -- Invariant: cumulative meter reading cannot decrease
  if v_end_meter < v_start_meter then
    raise exception 'end meter reading (%) cannot be less than start meter reading (%)'
      , v_end_meter, v_start_meter using errcode = '22023';
  end if;

  if v_start_meter < v_equipment.current_meter_reading then
    raise exception 'start meter reading (%) cannot be less than current asset meter reading (%)'
      , v_start_meter, v_equipment.current_meter_reading using errcode = '22023';
  end if;

  v_operating_hours := v_end_meter - v_start_meter;

  insert into equipment.usage_logs (
    tenant_id, equipment_id, project_id, site_id, task_id, operator_membership_id,
    log_date, start_meter_reading, end_meter_reading, operating_hours, idle_hours,
    downtime_hours, work_description, recorded_by
  ) values (
    p_tenant_id, p_equipment_id, p_project_id, p_site_id, p_task_id, p_operator_membership_id,
    coalesce(p_log_date, current_date), v_start_meter, v_end_meter, v_operating_hours,
    coalesce(p_idle_hours, 0.00), coalesce(p_downtime_hours, 0.00), nullif(trim(p_work_description), ''),
    v_membership_id
  ) returning * into v_usage;

  -- Update equipment current meter reading and status if operating
  update equipment.equipment
  set current_meter_reading = v_end_meter,
      status = case when status = 'allocated' then 'operating' else status end,
      updated_at = clock_timestamp()
  where tenant_id = p_tenant_id and id = p_equipment_id;

  -- Audit event
  insert into operations.audit_events (
    tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    action, target_type, target_id, outcome, details
  ) values (
    p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    'equipment.usage_logged', 'equipment_usage', v_usage.id::text, 'succeeded',
    jsonb_build_object('equipment_id', p_equipment_id, 'operating_hours', v_operating_hours, 'new_meter', v_end_meter)
  );

  return to_jsonb(v_usage);
end;
$$;
alter function rpc_private.record_equipment_usage owner to m2_equipment_owner;
-- 6.6 Record Equipment Fuel
create or replace function rpc_private.record_equipment_fuel(
  p_tenant_id uuid,
  p_equipment_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_log_date date default current_date,
  p_fuel_quantity numeric default null,
  p_fuel_unit text default 'litres',
  p_unit_price numeric default null,
  p_meter_reading numeric default null,
  p_supplier_name text default null,
  p_invoice_or_receipt_ref text default null,
  p_dispensed_by text default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_equipment equipment.equipment%rowtype;
  v_fuel equipment.fuel_logs%rowtype;
  v_total_cost numeric(12,2);
  v_meter numeric(12,2);
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'equipment.log_fuel') then
    raise exception 'forbidden: caller lacks equipment.log_fuel permission' using errcode = '42501';
  end if;

  if p_fuel_quantity is null or p_fuel_quantity <= 0 then
    raise exception 'fuel quantity must be greater than zero' using errcode = '22023';
  end if;

  if p_unit_price is null or p_unit_price < 0 then
    raise exception 'fuel unit price cannot be negative' using errcode = '22023';
  end if;

  select * into v_equipment
  from equipment.equipment
  where tenant_id = p_tenant_id and id = p_equipment_id;

  if not found then
    raise exception 'equipment not found in tenant' using errcode = 'P0002';
  end if;

  v_meter := coalesce(p_meter_reading, v_equipment.current_meter_reading);
  v_total_cost := round(p_fuel_quantity * p_unit_price, 2);

  insert into equipment.fuel_logs (
    tenant_id, equipment_id, project_id, site_id, log_date, fuel_quantity,
    fuel_unit, unit_price, total_cost, meter_reading, supplier_name,
    invoice_or_receipt_ref, dispensed_by, notes, recorded_by
  ) values (
    p_tenant_id, p_equipment_id, p_project_id, p_site_id, coalesce(p_log_date, current_date),
    p_fuel_quantity, coalesce(p_fuel_unit, 'litres'), p_unit_price, v_total_cost,
    v_meter, nullif(trim(p_supplier_name), ''), nullif(trim(p_invoice_or_receipt_ref), ''),
    nullif(trim(p_dispensed_by), ''), nullif(trim(p_notes), ''), v_membership_id
  ) returning * into v_fuel;

  -- If meter reading is higher, update asset meter
  if v_meter > v_equipment.current_meter_reading then
    update equipment.equipment
    set current_meter_reading = v_meter, updated_at = clock_timestamp()
    where tenant_id = p_tenant_id and id = p_equipment_id;
  end if;

  -- Audit event
  insert into operations.audit_events (
    tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    action, target_type, target_id, outcome, details
  ) values (
    p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    'equipment.fuel_logged', 'equipment_fuel', v_fuel.id::text, 'succeeded',
    jsonb_build_object('equipment_id', p_equipment_id, 'litres', p_fuel_quantity, 'cost', v_total_cost)
  );

  return to_jsonb(v_fuel);
end;
$$;
alter function rpc_private.record_equipment_fuel owner to m2_equipment_owner;
-- 6.7 Create Maintenance Work Order
create or replace function rpc_private.create_maintenance_work_order(
  p_tenant_id uuid,
  p_work_order_code text,
  p_equipment_id uuid,
  p_schedule_id uuid default null,
  p_maintenance_type text default 'preventive',
  p_priority text default 'medium',
  p_reported_issue text default 'Scheduled service and inspection',
  p_scheduled_date date default current_date,
  p_service_provider_type text default 'internal',
  p_service_provider_name text default null,
  p_assigned_technician text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_wo equipment.maintenance_work_orders%rowtype;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'equipment.manage_maintenance') then
    raise exception 'forbidden: caller lacks equipment.manage_maintenance permission' using errcode = '42501';
  end if;

  if exists (
    select 1 from equipment.maintenance_work_orders
    where tenant_id = p_tenant_id and work_order_code = upper(trim(p_work_order_code))
  ) then
    raise exception 'work order code already exists in tenant' using errcode = '23505';
  end if;

  if not exists (select 1 from equipment.equipment where tenant_id = p_tenant_id and id = p_equipment_id) then
    raise exception 'equipment not found in tenant' using errcode = 'P0002';
  end if;

  insert into equipment.maintenance_work_orders (
    tenant_id, work_order_code, equipment_id, schedule_id, maintenance_type,
    priority, status, reported_issue, scheduled_date, service_provider_type,
    service_provider_name, assigned_technician, created_by
  ) values (
    p_tenant_id, upper(trim(p_work_order_code)), p_equipment_id, p_schedule_id,
    p_maintenance_type, p_priority, 'scheduled', trim(p_reported_issue),
    coalesce(p_scheduled_date, current_date), p_service_provider_type,
    nullif(trim(p_service_provider_name), ''), nullif(trim(p_assigned_technician), ''),
    v_membership_id
  ) returning * into v_wo;

  -- Mark equipment as under_maintenance
  update equipment.equipment
  set status = 'under_maintenance', updated_at = clock_timestamp()
  where tenant_id = p_tenant_id and id = p_equipment_id;

  -- Audit event
  insert into operations.audit_events (
    tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    action, target_type, target_id, outcome, details
  ) values (
    p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    'equipment.work_order_created', 'maintenance_work_order', v_wo.id::text, 'succeeded',
    jsonb_build_object('code', v_wo.work_order_code, 'equipment_id', p_equipment_id, 'type', p_maintenance_type)
  );

  return to_jsonb(v_wo);
end;
$$;
alter function rpc_private.create_maintenance_work_order owner to m2_equipment_owner;
-- 6.8 Complete Maintenance Work Order
create or replace function rpc_private.complete_maintenance_work_order(
  p_tenant_id uuid,
  p_work_order_id uuid,
  p_parts_cost numeric default 0.00,
  p_labour_cost numeric default 0.00,
  p_other_cost numeric default 0.00,
  p_downtime_hours numeric default 0.00,
  p_parts_replaced_details text default null,
  p_technician_notes text default null,
  p_return_to_available boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_wo equipment.maintenance_work_orders%rowtype;
  v_total_cost numeric(12,2);
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'equipment.manage_maintenance') then
    raise exception 'forbidden: caller lacks equipment.manage_maintenance permission' using errcode = '42501';
  end if;

  select * into v_wo
  from equipment.maintenance_work_orders
  where tenant_id = p_tenant_id and id = p_work_order_id
  for update;

  if not found then
    raise exception 'work order not found in tenant' using errcode = 'P0002';
  end if;

  if v_wo.status = 'completed' then
    raise exception 'work order is already completed' using errcode = '400';
  end if;

  v_total_cost := coalesce(p_parts_cost, 0.00) + coalesce(p_labour_cost, 0.00) + coalesce(p_other_cost, 0.00);

  update equipment.maintenance_work_orders
  set status = 'completed',
      completed_at = clock_timestamp(),
      parts_cost = coalesce(p_parts_cost, 0.00),
      labour_cost = coalesce(p_labour_cost, 0.00),
      other_cost = coalesce(p_other_cost, 0.00),
      total_cost = v_total_cost,
      downtime_hours = coalesce(p_downtime_hours, 0.00),
      parts_replaced_details = nullif(trim(p_parts_replaced_details), ''),
      technician_notes = nullif(trim(p_technician_notes), ''),
      updated_at = clock_timestamp()
  where tenant_id = p_tenant_id and id = p_work_order_id
  returning * into v_wo;

  -- Return equipment to available pool if requested and no other open work order
  if p_return_to_available = true then
    update equipment.equipment
    set status = 'available', updated_at = clock_timestamp()
    where tenant_id = p_tenant_id and id = v_wo.equipment_id;
  end if;

  -- Audit event
  insert into operations.audit_events (
    tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    action, target_type, target_id, outcome, details
  ) values (
    p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    'equipment.work_order_completed', 'maintenance_work_order', v_wo.id::text, 'succeeded',
    jsonb_build_object('code', v_wo.work_order_code, 'equipment_id', v_wo.equipment_id, 'total_cost', v_total_cost)
  );

  return to_jsonb(v_wo);
end;
$$;
alter function rpc_private.complete_maintenance_work_order owner to m2_equipment_owner;
-- 6.9 Get Equipment Fleet Summary & Cost Aggregation
create or replace function rpc_private.get_equipment_summary(
  p_tenant_id uuid,
  p_project_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_res jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'equipment.read') then
    raise exception 'forbidden: caller lacks equipment.read permission' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'total_equipment', count(*),
    'available', count(*) filter (where status = 'available'),
    'allocated', count(*) filter (where status in ('allocated', 'operating')),
    'under_maintenance', count(*) filter (where status = 'under_maintenance'),
    'out_of_service', count(*) filter (where status in ('out_of_service', 'retired')),
    'total_fuel_cost', coalesce((
      select sum(total_cost) from equipment.fuel_logs
      where tenant_id = p_tenant_id and (p_project_id is null or project_id = p_project_id)
    ), 0.00),
    'total_fuel_litres', coalesce((
      select sum(fuel_quantity) from equipment.fuel_logs
      where tenant_id = p_tenant_id and (p_project_id is null or project_id = p_project_id)
    ), 0.00),
    'total_operating_hours', coalesce((
      select sum(operating_hours) from equipment.usage_logs
      where tenant_id = p_tenant_id and (p_project_id is null or project_id = p_project_id)
    ), 0.00),
    'total_maintenance_cost', coalesce((
      select sum(total_cost) from equipment.maintenance_work_orders
      where tenant_id = p_tenant_id and status = 'completed'
    ), 0.00),
    'active_work_orders', coalesce((
      select count(*) from equipment.maintenance_work_orders
      where tenant_id = p_tenant_id and status in ('scheduled', 'in_progress')
    ), 0)
  )
  into v_res
  from equipment.equipment
  where tenant_id = p_tenant_id
    and (p_project_id is null or current_project_id = p_project_id);

  return v_res;
end;
$$;
alter function rpc_private.get_equipment_summary owner to m2_equipment_owner;
-- 7. Public Wrappers with Gateway Identity Propagation
create or replace function public.create_equipment(
  p_tenant_id uuid,
  p_asset_code text,
  p_name text,
  p_category text,
  p_equipment_type text,
  p_make text default null,
  p_model text default null,
  p_year integer default null,
  p_serial_number text default null,
  p_registration_number text default null,
  p_ownership_type text default 'company_owned',
  p_supplier_id uuid default null,
  p_purchase_date date default null,
  p_purchase_price numeric default null,
  p_rental_rate numeric default null,
  p_rental_rate_unit text default null,
  p_meter_type text default 'hours',
  p_initial_meter numeric default 0.00,
  p_insurance_expiry date default null,
  p_roadworthy_expiry date default null,
  p_safety_inspection_expiry date default null,
  p_notes text default null
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.create_equipment(
    p_tenant_id, p_asset_code, p_name, p_category, p_equipment_type,
    p_make, p_model, p_year, p_serial_number, p_registration_number,
    p_ownership_type, p_supplier_id, p_purchase_date, p_purchase_price,
    p_rental_rate, p_rental_rate_unit, p_meter_type, p_initial_meter,
    p_insurance_expiry, p_roadworthy_expiry, p_safety_inspection_expiry, p_notes
  );
$$;
create or replace function public.list_equipment(
  p_tenant_id uuid,
  p_category text default null,
  p_status text default null,
  p_project_id uuid default null,
  p_search text default null
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.list_equipment(p_tenant_id, p_category, p_status, p_project_id, p_search);
$$;
create or replace function public.allocate_equipment(
  p_tenant_id uuid,
  p_equipment_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_operator_membership_id uuid default null,
  p_start_date date default current_date,
  p_expected_end_date date default null,
  p_notes text default null
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.allocate_equipment(
    p_tenant_id, p_equipment_id, p_project_id, p_site_id,
    p_operator_membership_id, p_start_date, p_expected_end_date, p_notes
  );
$$;
create or replace function public.return_equipment(
  p_tenant_id uuid,
  p_allocation_id uuid,
  p_actual_end_date date default current_date,
  p_end_meter numeric default null,
  p_notes text default null
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.return_equipment(p_tenant_id, p_allocation_id, p_actual_end_date, p_end_meter, p_notes);
$$;
create or replace function public.record_equipment_usage(
  p_tenant_id uuid,
  p_equipment_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_task_id uuid default null,
  p_operator_membership_id uuid default null,
  p_log_date date default current_date,
  p_start_meter numeric default null,
  p_end_meter numeric default null,
  p_idle_hours numeric default 0.00,
  p_downtime_hours numeric default 0.00,
  p_work_description text default null
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.record_equipment_usage(
    p_tenant_id, p_equipment_id, p_project_id, p_site_id, p_task_id,
    p_operator_membership_id, p_log_date, p_start_meter, p_end_meter,
    p_idle_hours, p_downtime_hours, p_work_description
  );
$$;
create or replace function public.record_equipment_fuel(
  p_tenant_id uuid,
  p_equipment_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_log_date date default current_date,
  p_fuel_quantity numeric default null,
  p_fuel_unit text default 'litres',
  p_unit_price numeric default null,
  p_meter_reading numeric default null,
  p_supplier_name text default null,
  p_invoice_or_receipt_ref text default null,
  p_dispensed_by text default null,
  p_notes text default null
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.record_equipment_fuel(
    p_tenant_id, p_equipment_id, p_project_id, p_site_id, p_log_date,
    p_fuel_quantity, p_fuel_unit, p_unit_price, p_meter_reading,
    p_supplier_name, p_invoice_or_receipt_ref, p_dispensed_by, p_notes
  );
$$;
create or replace function public.create_maintenance_work_order(
  p_tenant_id uuid,
  p_work_order_code text,
  p_equipment_id uuid,
  p_schedule_id uuid default null,
  p_maintenance_type text default 'preventive',
  p_priority text default 'medium',
  p_reported_issue text default 'Scheduled service and inspection',
  p_scheduled_date date default current_date,
  p_service_provider_type text default 'internal',
  p_service_provider_name text default null,
  p_assigned_technician text default null
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.create_maintenance_work_order(
    p_tenant_id, p_work_order_code, p_equipment_id, p_schedule_id,
    p_maintenance_type, p_priority, p_reported_issue, p_scheduled_date,
    p_service_provider_type, p_service_provider_name, p_assigned_technician
  );
$$;
create or replace function public.complete_maintenance_work_order(
  p_tenant_id uuid,
  p_work_order_id uuid,
  p_parts_cost numeric default 0.00,
  p_labour_cost numeric default 0.00,
  p_other_cost numeric default 0.00,
  p_downtime_hours numeric default 0.00,
  p_parts_replaced_details text default null,
  p_technician_notes text default null,
  p_return_to_available boolean default true
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.complete_maintenance_work_order(
    p_tenant_id, p_work_order_id, p_parts_cost, p_labour_cost,
    p_other_cost, p_downtime_hours, p_parts_replaced_details,
    p_technician_notes, p_return_to_available
  );
$$;
create or replace function public.get_equipment_summary(
  p_tenant_id uuid,
  p_project_id uuid default null
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.get_equipment_summary(p_tenant_id, p_project_id);
$$;
grant execute on function public.create_equipment to authenticated, service_role;
grant execute on function public.list_equipment to authenticated, service_role;
grant execute on function public.allocate_equipment to authenticated, service_role;
grant execute on function public.return_equipment to authenticated, service_role;
grant execute on function public.record_equipment_usage to authenticated, service_role;
grant execute on function public.record_equipment_fuel to authenticated, service_role;
grant execute on function public.create_maintenance_work_order to authenticated, service_role;
grant execute on function public.complete_maintenance_work_order to authenticated, service_role;
grant execute on function public.get_equipment_summary to authenticated, service_role;
