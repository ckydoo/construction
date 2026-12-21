-- Exported unchanged from the live migration history: 202610150036 m2_financial_budgets.
-- Migration: 202610150036_m2_financial_budgets.sql
-- Description: M2-006 Project Budgets & Financial Management Schema, RLS, and RPCs

-- 1. Create Schema and Owner Role
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'm2_finance_owner') then
    create role m2_finance_owner with nologin noinherit;
  end if;
end $$;
grant m2_finance_owner to postgres;
create schema if not exists finance authorization m2_finance_owner;
revoke all on schema finance from public, anon, authenticated;
grant create, usage on schema finance to postgres, m2_finance_owner;
grant usage on schema finance to authenticated, service_role, anon;
grant usage, create on schema rpc_private to m2_finance_owner;
grant usage on schema platform, iam, security, operations, projects, procurement, inventory, equipment, workforce to m2_finance_owner;
grant execute on function security.current_user_id() to m2_finance_owner;
grant execute on function security.active_membership_id(uuid) to m2_finance_owner;
grant execute on function security.has_permission(uuid, text) to m2_finance_owner;
grant select on platform.tenants to m2_finance_owner;
grant select, insert, update on iam.identity_refs to m2_finance_owner;
grant select on iam.memberships, iam.membership_roles, iam.roles, iam.permissions, iam.role_permissions to m2_finance_owner;
grant select on projects.projects, projects.sites, projects.tasks to m2_finance_owner;
grant select on procurement.purchase_orders, procurement.purchase_order_items to m2_finance_owner;
grant select on inventory.stock_movements, inventory.stock_balances to m2_finance_owner;
grant select on equipment.equipment, equipment.usage_logs, equipment.fuel_logs, equipment.maintenance_work_orders to m2_finance_owner;
grant select on workforce.workers, workforce.timesheets, workforce.timesheet_entries to m2_finance_owner;
grant select, insert on operations.audit_events, operations.outbox_events to m2_finance_owner;
-- Cross-schema RLS policies for m2_finance_owner
create policy finance_owner_projects on projects.projects
  for select to m2_finance_owner using (true);
create policy finance_owner_sites on projects.sites
  for select to m2_finance_owner using (true);
create policy finance_owner_tasks on projects.tasks
  for select to m2_finance_owner using (true);
create policy finance_owner_memberships on iam.memberships
  for select to m2_finance_owner using (true);
create policy finance_owner_tenants on platform.tenants
  for select to m2_finance_owner using (true);
create policy finance_owner_audit_events on operations.audit_events
  for all to m2_finance_owner using (true) with check (true);
-- 2. Register IAM Permissions for Finance Module
insert into iam.permissions (key, domain, description, risk_level, assignable_to_tenant_roles)
values
  ('finance.read', 'finance', 'View project budgets, cost codes, actual costs, and progress claims', 'low', true),
  ('finance.manage_budget', 'finance', 'Create and edit project budgets and cost codes', 'medium', true),
  ('finance.approve_budget', 'finance', 'Approve baseline budgets and budget revisions', 'high', true),
  ('finance.record_cost', 'finance', 'Record direct costs or sync recognized operational expenses', 'medium', true),
  ('finance.manage_claims', 'finance', 'Create and submit client progress claims', 'medium', true),
  ('finance.certify_claims', 'finance', 'Certify progress claims and record client valuations', 'high', true)
on conflict (key) do nothing;
insert into iam.role_permissions (tenant_id, role_id, permission_key, created_by)
select r.tenant_id, r.id, p.key, r.created_by
from iam.roles r
cross join iam.permissions p
where (r.is_owner_role = true or r.name in ('Owner', 'Tenant Admin', 'Administrator', 'Financial Controller', 'Quantity Surveyor')) and r.state = 'active'
  and p.domain = 'finance'
on conflict (tenant_id, role_id, permission_key) do nothing;
insert into iam.role_permissions (tenant_id, role_id, permission_key, created_by)
select r.tenant_id, r.id, p.key, r.created_by
from iam.roles r
cross join iam.permissions p
where r.name in ('Standard Member', 'Project Manager') and r.state = 'active'
  and p.key in ('finance.read', 'finance.manage_budget', 'finance.record_cost', 'finance.manage_claims')
on conflict (tenant_id, role_id, permission_key) do nothing;
-- 3. Create Tables

-- Table: finance.cost_codes
create table if not exists finance.cost_codes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  code text not null,
  name text not null,
  category text not null check (category in ('general', 'sitework', 'concrete', 'masonry', 'metals', 'wood', 'thermal', 'finishes', 'equipment', 'mechanical', 'electrical', 'labour', 'other')),
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default clock_timestamp(),
  unique (tenant_id, code)
);
-- Table: finance.project_budgets
create table if not exists finance.project_budgets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  project_id uuid not null references projects.projects(id) on delete cascade,
  budget_code text not null,
  title text not null,
  currency text not null default 'USD',
  baseline_amount numeric(15, 2) not null default 0.00 check (baseline_amount >= 0),
  revised_amount numeric(15, 2) not null default 0.00 check (revised_amount >= 0),
  contingency_amount numeric(15, 2) not null default 0.00 check (contingency_amount >= 0),
  status text not null default 'draft' check (status in ('draft', 'approved', 'superseded')),
  version integer not null default 1,
  approved_by_user_id uuid,
  approved_at timestamptz,
  notes text,
  created_by_user_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (tenant_id, budget_code),
  unique (tenant_id, project_id, version)
);
-- Table: finance.budget_lines
create table if not exists finance.budget_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  budget_id uuid not null references finance.project_budgets(id) on delete cascade,
  cost_code_id uuid not null references finance.cost_codes(id),
  description text,
  original_amount numeric(15, 2) not null default 0.00 check (original_amount >= 0),
  revised_amount numeric(15, 2) not null default 0.00 check (revised_amount >= 0),
  committed_amount numeric(15, 2) not null default 0.00 check (committed_amount >= 0),
  actual_amount numeric(15, 2) not null default 0.00 check (actual_amount >= 0),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (budget_id, cost_code_id)
);
-- Table: finance.cost_commitments
create table if not exists finance.cost_commitments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  project_id uuid not null references projects.projects(id) on delete cascade,
  cost_code_id uuid references finance.cost_codes(id),
  commitment_type text not null check (commitment_type in ('purchase_order', 'subcontract', 'rental_agreement', 'other')),
  reference_id uuid,
  reference_code text,
  amount numeric(15, 2) not null check (amount >= 0),
  currency text not null default 'USD',
  status text not null default 'committed' check (status in ('committed', 'fulfilled', 'cancelled')),
  notes text,
  created_at timestamptz not null default clock_timestamp()
);
-- Table: finance.actual_costs
create table if not exists finance.actual_costs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  project_id uuid not null references projects.projects(id) on delete cascade,
  site_id uuid references projects.sites(id),
  cost_code_id uuid references finance.cost_codes(id),
  cost_source text not null check (cost_source in ('material_issue', 'labour_timesheet', 'equipment_usage', 'equipment_fuel', 'equipment_maintenance', 'direct_expense', 'subcontractor_invoice')),
  source_reference_id uuid,
  source_reference_code text,
  amount numeric(15, 2) not null check (amount >= 0),
  currency text not null default 'USD',
  date date not null,
  description text not null,
  created_by_user_id uuid,
  created_at timestamptz not null default clock_timestamp()
);
-- Table: finance.progress_claims
create table if not exists finance.progress_claims (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  project_id uuid not null references projects.projects(id) on delete cascade,
  claim_number text not null,
  claim_period_start date not null,
  claim_period_end date not null,
  gross_amount numeric(15, 2) not null check (gross_amount >= 0),
  retention_rate numeric(5, 4) not null default 0.0500 check (retention_rate >= 0 and retention_rate <= 1),
  retention_amount numeric(15, 2) not null default 0.00 check (retention_amount >= 0),
  net_claimed_amount numeric(15, 2) not null check (net_claimed_amount >= 0),
  certified_amount numeric(15, 2),
  paid_amount numeric(15, 2) default 0.00 check (paid_amount >= 0),
  currency text not null default 'USD',
  status text not null default 'draft' check (status in ('draft', 'submitted', 'certified', 'paid', 'disputed')),
  submitted_at timestamptz,
  certified_at timestamptz,
  paid_at timestamptz,
  notes text,
  created_by_user_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (tenant_id, claim_number),
  check (claim_period_end >= claim_period_start)
);
-- 4. Set Ownership and Grant Table Permissions
alter table finance.cost_codes owner to m2_finance_owner;
alter table finance.project_budgets owner to m2_finance_owner;
alter table finance.budget_lines owner to m2_finance_owner;
alter table finance.cost_commitments owner to m2_finance_owner;
alter table finance.actual_costs owner to m2_finance_owner;
alter table finance.progress_claims owner to m2_finance_owner;
grant select, insert, update, delete on all tables in schema finance to authenticated, service_role, m2_finance_owner;
-- 5. Force Row Level Security
alter table finance.cost_codes enable row level security;
alter table finance.cost_codes force row level security;
create policy finance_owner_cost_codes on finance.cost_codes to m2_finance_owner using (true) with check (true);
alter table finance.project_budgets enable row level security;
alter table finance.project_budgets force row level security;
create policy finance_owner_project_budgets on finance.project_budgets to m2_finance_owner using (true) with check (true);
alter table finance.budget_lines enable row level security;
alter table finance.budget_lines force row level security;
create policy finance_owner_budget_lines on finance.budget_lines to m2_finance_owner using (true) with check (true);
alter table finance.cost_commitments enable row level security;
alter table finance.cost_commitments force row level security;
create policy finance_owner_cost_commitments on finance.cost_commitments to m2_finance_owner using (true) with check (true);
alter table finance.actual_costs enable row level security;
alter table finance.actual_costs force row level security;
create policy finance_owner_actual_costs on finance.actual_costs to m2_finance_owner using (true) with check (true);
alter table finance.progress_claims enable row level security;
alter table finance.progress_claims force row level security;
create policy finance_owner_progress_claims on finance.progress_claims to m2_finance_owner using (true) with check (true);
-- 6. Helper & RPC Functions in rpc_private

-- Helper: seed_standard_cost_codes
create or replace function rpc_private.seed_standard_cost_codes(
  p_tenant_id uuid
)
returns integer
language plpgsql
security definer
set search_path = finance, platform, iam, security, pg_temp
as $$
declare
  v_count integer := 0;
begin
  insert into finance.cost_codes (tenant_id, code, name, category, description)
  values
    (p_tenant_id, '01-000', 'General Requirements & Site Mobilization', 'general', 'Supervision, temporary facilities, site overhead'),
    (p_tenant_id, '02-000', 'Sitework, Earthwork & Demolition', 'sitework', 'Excavation, grading, soil treatment, compaction'),
    (p_tenant_id, '03-000', 'Concrete & Foundations', 'concrete', 'Ready-mix concrete, formwork, pouring and curing'),
    (p_tenant_id, '03-200', 'Reinforcing Steel & Rebar', 'concrete', 'Rebar bending, cutting, mesh and tying'),
    (p_tenant_id, '04-000', 'Masonry & Blockwork', 'masonry', 'CMU blocks, mortar, lintels, brickwork'),
    (p_tenant_id, '05-000', 'Metals & Structural Steel', 'metals', 'Beams, structural fabrication, welding and fasteners'),
    (p_tenant_id, '06-000', 'Wood, Carpentry & Rough Framing', 'wood', 'Timber framing, scaffolding boards, shuttering ply'),
    (p_tenant_id, '07-000', 'Thermal & Moisture Protection', 'thermal', 'Waterproofing, membrane, thermal insulation'),
    (p_tenant_id, '08-000', 'Doors, Windows & Glazing', 'finishes', 'Commercial doors, curtain walls, hardware'),
    (p_tenant_id, '09-000', 'Interior Finishes & Plastering', 'finishes', 'Drywall, screed, tiles, painting and coating'),
    (p_tenant_id, '15-000', 'Mechanical, Plumbing & HVAC', 'mechanical', 'Piping, sanitary fixtures, ducts, ventilation'),
    (p_tenant_id, '16-000', 'Electrical & Power Distribution', 'electrical', 'Conduits, wiring, panels, transformers, lighting'),
    (p_tenant_id, 'EQ-000', 'Plant & Heavy Fleet Equipment', 'equipment', 'Machinery hire, fuel, maintenance work orders'),
    (p_tenant_id, 'LB-000', 'Site Labour & Subcontract Work', 'labour', 'Trade workforce, direct operatives, overtime')
  on conflict (tenant_id, code) do nothing;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
alter function rpc_private.seed_standard_cost_codes owner to m2_finance_owner;
-- RPC: create_cost_code
create or replace function rpc_private.create_cost_code(
  p_tenant_id uuid,
  p_code text,
  p_name text,
  p_category text,
  p_description text default null,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language plpgsql
security definer
set search_path = finance, platform, iam, security, operations, pg_temp
as $$
declare
  v_user_id uuid;
  v_membership_id uuid;
  v_record finance.cost_codes;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'Active membership in tenant % required', p_tenant_id using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.manage_budget') then
    raise exception 'Permission finance.manage_budget required' using errcode = '42501';
  end if;

  if exists (select 1 from finance.cost_codes where tenant_id = p_tenant_id and code = trim(p_code)) then
    raise exception 'Cost code % already exists', trim(p_code) using errcode = '23505';
  end if;

  insert into finance.cost_codes (
    tenant_id,
    code,
    name,
    category,
    description
  ) values (
    p_tenant_id,
    trim(p_code),
    trim(p_name),
    trim(p_category),
    trim(p_description)
  )
  returning * into v_record;

  -- Record audit event
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'finance', clock_timestamp(), v_user_id, v_membership_id,
    p_request_id, p_correlation_id, 'create_cost_code', 'cost_code', v_record.id, 'success',
    jsonb_build_object('code', v_record.code, 'name', v_record.name, 'category', v_record.category)
  );

  return jsonb_build_object(
    'id', v_record.id,
    'tenant_id', v_record.tenant_id,
    'code', v_record.code,
    'name', v_record.name,
    'category', v_record.category,
    'description', v_record.description,
    'is_active', v_record.is_active,
    'created_at', v_record.created_at
  );
end;
$$;
alter function rpc_private.create_cost_code owner to m2_finance_owner;
-- RPC: list_cost_codes
create or replace function rpc_private.list_cost_codes(
  p_tenant_id uuid,
  p_category text default null
)
returns jsonb
language plpgsql
security definer
set search_path = finance, platform, iam, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_res jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.read') then
    raise exception 'Permission finance.read required' using errcode = '42501';
  end if;

  -- Automatically seed standard codes if tenant has none
  if not exists (select 1 from finance.cost_codes where tenant_id = p_tenant_id) then
    perform rpc_private.seed_standard_cost_codes(p_tenant_id);
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', cc.id,
      'tenant_id', cc.tenant_id,
      'code', cc.code,
      'name', cc.name,
      'category', cc.category,
      'description', cc.description,
      'is_active', cc.is_active,
      'created_at', cc.created_at
    ) order by cc.code asc
  ), '[]'::jsonb)
  into v_res
  from finance.cost_codes cc
  where cc.tenant_id = p_tenant_id
    and (p_category is null or cc.category = p_category);

  return v_res;
end;
$$;
alter function rpc_private.list_cost_codes owner to m2_finance_owner;
-- RPC: create_project_budget
create or replace function rpc_private.create_project_budget(
  p_tenant_id uuid,
  p_project_id uuid,
  p_budget_code text,
  p_title text,
  p_currency text default 'USD',
  p_contingency_amount numeric default 0.00,
  p_notes text default null,
  p_lines jsonb default '[]'::jsonb,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language plpgsql
security definer
set search_path = finance, projects, platform, iam, security, operations, pg_temp
as $$
declare
  v_user_id uuid;
  v_membership_id uuid;
  v_budget finance.project_budgets;
  v_line jsonb;
  v_cost_code_id uuid;
  v_line_amount numeric(15, 2);
  v_line_desc text;
  v_total_baseline numeric(15, 2) := 0.00;
  v_version integer := 1;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'Active membership in tenant % required', p_tenant_id using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.manage_budget') then
    raise exception 'Permission finance.manage_budget required' using errcode = '42501';
  end if;

  -- Validate project exists and belongs to tenant
  if not exists (select 1 from projects.projects where id = p_project_id and tenant_id = p_tenant_id) then
    raise exception 'Project not found in current tenant' using errcode = 'P0002';
  end if;

  -- Compute next version for project
  select coalesce(max(version), 0) + 1 into v_version
  from finance.project_budgets
  where tenant_id = p_tenant_id and project_id = p_project_id;

  -- Create budget record
  insert into finance.project_budgets (
    tenant_id,
    project_id,
    budget_code,
    title,
    currency,
    baseline_amount,
    revised_amount,
    contingency_amount,
    status,
    version,
    notes,
    created_by_user_id
  ) values (
    p_tenant_id,
    p_project_id,
    trim(p_budget_code),
    trim(p_title),
    upper(trim(coalesce(p_currency, 'USD'))),
    0.00,
    0.00,
    greatest(coalesce(p_contingency_amount, 0.00), 0.00),
    'draft',
    v_version,
    trim(p_notes),
    v_user_id
  )
  returning * into v_budget;

  -- Process line items
  for v_line in select * from jsonb_array_elements(p_lines)
  loop
    v_cost_code_id := (v_line->>'cost_code_id')::uuid;
    if v_cost_code_id is null then
      v_cost_code_id := (v_line->>'costCodeId')::uuid;
    end if;

    v_line_amount := coalesce((v_line->>'original_amount')::numeric, (v_line->>'originalAmount')::numeric, 0.00);
    v_line_desc := coalesce(v_line->>'description', '');

    if v_cost_code_id is not null and v_line_amount >= 0 then
      insert into finance.budget_lines (
        tenant_id,
        budget_id,
        cost_code_id,
        description,
        original_amount,
        revised_amount,
        committed_amount,
        actual_amount
      ) values (
        p_tenant_id,
        v_budget.id,
        v_cost_code_id,
        v_line_desc,
        v_line_amount,
        v_line_amount,
        0.00,
        0.00
      );
      v_total_baseline := v_total_baseline + v_line_amount;
    end if;
  end loop;

  -- Update budget baseline and revised totals
  update finance.project_budgets
  set baseline_amount = v_total_baseline,
      revised_amount = v_total_baseline + contingency_amount,
      updated_at = clock_timestamp()
  where id = v_budget.id
  returning * into v_budget;

  -- Record audit event
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'finance', clock_timestamp(), v_user_id, v_membership_id,
    p_request_id, p_correlation_id, 'create_project_budget', 'project_budget', v_budget.id, 'success',
    jsonb_build_object(
      'budget_code', v_budget.budget_code,
      'project_id', p_project_id,
      'baseline_amount', v_total_baseline,
      'lines_count', jsonb_array_length(p_lines)
    )
  );

  return jsonb_build_object(
    'id', v_budget.id,
    'tenant_id', v_budget.tenant_id,
    'project_id', v_budget.project_id,
    'budget_code', v_budget.budget_code,
    'title', v_budget.title,
    'currency', v_budget.currency,
    'baseline_amount', v_budget.baseline_amount,
    'revised_amount', v_budget.revised_amount,
    'contingency_amount', v_budget.contingency_amount,
    'status', v_budget.status,
    'version', v_budget.version,
    'notes', v_budget.notes,
    'created_at', v_budget.created_at
  );
end;
$$;
alter function rpc_private.create_project_budget owner to m2_finance_owner;
-- RPC: approve_project_budget
create or replace function rpc_private.approve_project_budget(
  p_tenant_id uuid,
  p_budget_id uuid,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language plpgsql
security definer
set search_path = finance, platform, iam, security, operations, pg_temp
as $$
declare
  v_user_id uuid;
  v_membership_id uuid;
  v_budget finance.project_budgets;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'Active membership in tenant % required', p_tenant_id using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.approve_budget') then
    raise exception 'Permission finance.approve_budget required' using errcode = '42501';
  end if;

  select * into v_budget
  from finance.project_budgets
  where id = p_budget_id and tenant_id = p_tenant_id;

  if v_budget.id is null then
    raise exception 'Budget not found' using errcode = 'P0002';
  end if;

  if v_budget.status = 'approved' then
    raise exception 'Budget is already approved' using errcode = '22000';
  end if;

  -- Mark existing approved budgets for this project as superseded
  update finance.project_budgets
  set status = 'superseded',
      updated_at = clock_timestamp()
  where tenant_id = p_tenant_id
    and project_id = v_budget.project_id
    and status = 'approved';

  -- Approve this budget
  update finance.project_budgets
  set status = 'approved',
      approved_by_user_id = v_user_id,
      approved_at = clock_timestamp(),
      updated_at = clock_timestamp()
  where id = p_budget_id
  returning * into v_budget;

  -- Record audit event
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'finance', clock_timestamp(), v_user_id, v_membership_id,
    p_request_id, p_correlation_id, 'approve_project_budget', 'project_budget', v_budget.id, 'success',
    jsonb_build_object('budget_code', v_budget.budget_code, 'version', v_budget.version)
  );

  return jsonb_build_object(
    'id', v_budget.id,
    'tenant_id', v_budget.tenant_id,
    'project_id', v_budget.project_id,
    'budget_code', v_budget.budget_code,
    'title', v_budget.title,
    'status', v_budget.status,
    'version', v_budget.version,
    'baseline_amount', v_budget.baseline_amount,
    'revised_amount', v_budget.revised_amount,
    'approved_at', v_budget.approved_at
  );
end;
$$;
alter function rpc_private.approve_project_budget owner to m2_finance_owner;
-- RPC: list_project_budgets
create or replace function rpc_private.list_project_budgets(
  p_tenant_id uuid,
  p_project_id uuid default null,
  p_status text default null
)
returns jsonb
language plpgsql
security definer
set search_path = finance, projects, platform, iam, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_res jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.read') then
    raise exception 'Permission finance.read required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', b.id,
      'tenant_id', b.tenant_id,
      'project_id', b.project_id,
      'project_name', p.name,
      'budget_code', b.budget_code,
      'title', b.title,
      'currency', b.currency,
      'baseline_amount', b.baseline_amount,
      'revised_amount', b.revised_amount,
      'contingency_amount', b.contingency_amount,
      'status', b.status,
      'version', b.version,
      'approved_at', b.approved_at,
      'notes', b.notes,
      'created_at', b.created_at,
      'lines_count', coalesce((select count(*) from finance.budget_lines l where l.budget_id = b.id), 0),
      'total_committed', coalesce((select sum(l.committed_amount) from finance.budget_lines l where l.budget_id = b.id), 0.00),
      'total_actual', coalesce((select sum(l.actual_amount) from finance.budget_lines l where l.budget_id = b.id), 0.00)
    ) order by b.created_at desc
  ), '[]'::jsonb)
  into v_res
  from finance.project_budgets b
  join projects.projects p on p.id = b.project_id
  where b.tenant_id = p_tenant_id
    and (p_project_id is null or b.project_id = p_project_id)
    and (p_status is null or b.status = p_status);

  return v_res;
end;
$$;
alter function rpc_private.list_project_budgets owner to m2_finance_owner;
-- RPC: get_budget_detail
create or replace function rpc_private.get_budget_detail(
  p_tenant_id uuid,
  p_budget_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = finance, projects, platform, iam, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_budget record;
  v_lines jsonb;
  v_commitments jsonb;
  v_actuals jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.read') then
    raise exception 'Permission finance.read required' using errcode = '42501';
  end if;

  select
    b.*,
    p.name as project_name
  into v_budget
  from finance.project_budgets b
  join projects.projects p on p.id = b.project_id
  where b.id = p_budget_id and b.tenant_id = p_tenant_id;

  if v_budget.id is null then
    raise exception 'Budget not found' using errcode = 'P0002';
  end if;

  -- Aggregate lines with cost code details
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', l.id,
      'cost_code_id', l.cost_code_id,
      'cost_code', cc.code,
      'cost_code_name', cc.name,
      'category', cc.category,
      'description', l.description,
      'original_amount', l.original_amount,
      'revised_amount', l.revised_amount,
      'committed_amount', l.committed_amount,
      'actual_amount', l.actual_amount,
      'variance', (l.revised_amount - l.actual_amount),
      'variance_percentage', case
        when l.revised_amount > 0 then round(((l.revised_amount - l.actual_amount) / l.revised_amount) * 100, 2)
        else 0.00
      end
    ) order by cc.code asc
  ), '[]'::jsonb) into v_lines
  from finance.budget_lines l
  join finance.cost_codes cc on cc.id = l.cost_code_id
  where l.budget_id = p_budget_id;

  -- Commitments for this project
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'commitment_type', c.commitment_type,
      'reference_code', c.reference_code,
      'amount', c.amount,
      'currency', c.currency,
      'status', c.status,
      'notes', c.notes,
      'created_at', c.created_at
    ) order by c.created_at desc
  ), '[]'::jsonb) into v_commitments
  from finance.cost_commitments c
  where c.project_id = v_budget.project_id and c.tenant_id = p_tenant_id;

  -- Actual costs for this project
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', a.id,
      'cost_source', a.cost_source,
      'source_reference_code', a.source_reference_code,
      'amount', a.amount,
      'currency', a.currency,
      'date', a.date,
      'description', a.description,
      'created_at', a.created_at
    ) order by a.date desc
  ), '[]'::jsonb) into v_actuals
  from finance.actual_costs a
  where a.project_id = v_budget.project_id and a.tenant_id = p_tenant_id;

  return jsonb_build_object(
    'budget', row_to_json(v_budget),
    'lines', v_lines,
    'commitments', v_commitments,
    'actuals', v_actuals
  );
end;
$$;
alter function rpc_private.get_budget_detail owner to m2_finance_owner;
-- RPC: record_actual_cost
create or replace function rpc_private.record_actual_cost(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_cost_code_id uuid default null,
  p_cost_source text default 'direct_expense',
  p_source_reference_id uuid default null,
  p_source_reference_code text default null,
  p_amount numeric default 0.00,
  p_currency text default 'USD',
  p_date date default current_date,
  p_description text default 'Cost Recognized',
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language plpgsql
security definer
set search_path = finance, projects, platform, iam, security, operations, pg_temp
as $$
declare
  v_user_id uuid;
  v_membership_id uuid;
  v_cost finance.actual_costs;
  v_active_budget_id uuid;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'Active membership in tenant % required', p_tenant_id using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.record_cost') then
    raise exception 'Permission finance.record_cost required' using errcode = '42501';
  end if;

  if p_amount <= 0 then
    raise exception 'Cost amount must be greater than zero' using errcode = '22000';
  end if;

  insert into finance.actual_costs (
    tenant_id,
    project_id,
    site_id,
    cost_code_id,
    cost_source,
    source_reference_id,
    source_reference_code,
    amount,
    currency,
    date,
    description,
    created_by_user_id
  ) values (
    p_tenant_id,
    p_project_id,
    p_site_id,
    p_cost_code_id,
    p_cost_source,
    p_source_reference_id,
    p_source_reference_code,
    p_amount,
    upper(coalesce(p_currency, 'USD')),
    coalesce(p_date, current_date),
    trim(p_description),
    v_user_id
  )
  returning * into v_cost;

  -- Update active budget line if matching cost code exists
  if p_cost_code_id is not null then
    select id into v_active_budget_id
    from finance.project_budgets
    where tenant_id = p_tenant_id and project_id = p_project_id and status = 'approved'
    order by version desc limit 1;

    if v_active_budget_id is not null then
      update finance.budget_lines
      set actual_amount = actual_amount + p_amount,
          updated_at = clock_timestamp()
      where budget_id = v_active_budget_id and cost_code_id = p_cost_code_id;
    end if;
  end if;

  -- Record audit event
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'finance', clock_timestamp(), v_user_id, v_membership_id,
    p_request_id, p_correlation_id, 'record_actual_cost', 'actual_cost', v_cost.id, 'success',
    jsonb_build_object(
      'project_id', p_project_id,
      'amount', p_amount,
      'cost_source', p_cost_source,
      'source_code', p_source_reference_code
    )
  );

  return jsonb_build_object(
    'id', v_cost.id,
    'tenant_id', v_cost.tenant_id,
    'project_id', v_cost.project_id,
    'cost_code_id', v_cost.cost_code_id,
    'cost_source', v_cost.cost_source,
    'amount', v_cost.amount,
    'currency', v_cost.currency,
    'date', v_cost.date,
    'description', v_cost.description,
    'created_at', v_cost.created_at
  );
end;
$$;
alter function rpc_private.record_actual_cost owner to m2_finance_owner;
-- RPC: sync_project_actual_costs
create or replace function rpc_private.sync_project_actual_costs(
  p_tenant_id uuid,
  p_project_id uuid,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language plpgsql
security definer
set search_path = finance, workforce, equipment, inventory, projects, platform, iam, security, operations, pg_temp
as $$
declare
  v_user_id uuid;
  v_membership_id uuid;
  v_timesheet_costs numeric(15, 2) := 0.00;
  v_equipment_costs numeric(15, 2) := 0.00;
  v_labour_cost_code_id uuid;
  v_eq_cost_code_id uuid;
  v_rec record;
  v_inserted_count integer := 0;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'Active membership in tenant % required', p_tenant_id using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.record_cost') then
    raise exception 'Permission finance.record_cost required' using errcode = '42501';
  end if;

  -- Locate or create Labour and Equipment default cost codes
  select id into v_labour_cost_code_id
  from finance.cost_codes
  where tenant_id = p_tenant_id and code = 'LB-000' limit 1;

  if v_labour_cost_code_id is null then
    perform rpc_private.seed_standard_cost_codes(p_tenant_id);
    select id into v_labour_cost_code_id
    from finance.cost_codes
    where tenant_id = p_tenant_id and code = 'LB-000' limit 1;
  end if;

  select id into v_eq_cost_code_id
  from finance.cost_codes
  where tenant_id = p_tenant_id and code = 'EQ-000' limit 1;

  -- 1. Sync Approved Timesheets that haven't been recognized yet
  for v_rec in
    select
      ts.id as timesheet_id,
      ts.site_id,
      ts.period_end_date,
      ts.total_labour_cost,
      ts.currency,
      w.first_name || ' ' || w.last_name as worker_name
    from workforce.timesheets ts
    join workforce.workers w on w.id = ts.worker_id
    where ts.tenant_id = p_tenant_id
      and ts.project_id = p_project_id
      and ts.status = 'approved'
      and not exists (
        select 1 from finance.actual_costs
        where tenant_id = p_tenant_id
          and cost_source = 'labour_timesheet'
          and source_reference_id = ts.id
      )
  loop
    if v_rec.total_labour_cost > 0 then
      perform rpc_private.record_actual_cost(
        p_tenant_id,
        p_project_id,
        v_rec.site_id,
        v_labour_cost_code_id,
        'labour_timesheet',
        v_rec.timesheet_id,
        'TS-' || substring(v_rec.timesheet_id::text, 1, 8),
        v_rec.total_labour_cost,
        v_rec.currency,
        v_rec.period_end_date,
        'Labour cost recognized for ' || v_rec.worker_name,
        p_request_id,
        p_correlation_id
      );
      v_timesheet_costs := v_timesheet_costs + v_rec.total_labour_cost;
      v_inserted_count := v_inserted_count + 1;
    end if;
  end loop;

  -- 2. Sync Equipment Maintenance Work Orders (completed)
  for v_rec in
    select
      wo.id as work_order_id,
      eq.current_site_id as site_id,
      wo.total_cost,
      wo.currency,
      wo.completed_at::date as completed_date,
      eq.asset_name
    from equipment.maintenance_work_orders wo
    join equipment.equipment eq on eq.id = wo.equipment_id
    where wo.tenant_id = p_tenant_id
      and eq.current_project_id = p_project_id
      and wo.status = 'completed'
      and not exists (
        select 1 from finance.actual_costs
        where tenant_id = p_tenant_id
          and cost_source = 'equipment_maintenance'
          and source_reference_id = wo.id
      )
  loop
    if v_rec.total_cost > 0 then
      perform rpc_private.record_actual_cost(
        p_tenant_id,
        p_project_id,
        v_rec.site_id,
        v_eq_cost_code_id,
        'equipment_maintenance',
        v_rec.work_order_id,
        'WO-' || substring(v_rec.work_order_id::text, 1, 8),
        v_rec.total_cost,
        v_rec.currency,
        coalesce(v_rec.completed_date, current_date),
        'Equipment maintenance cost for ' || v_rec.asset_name,
        p_request_id,
        p_correlation_id
      );
      v_equipment_costs := v_equipment_costs + v_rec.total_cost;
      v_inserted_count := v_inserted_count + 1;
    end if;
  end loop;

  -- 3. Sync Equipment Fuel Logs
  for v_rec in
    select
      fl.id as fuel_log_id,
      fl.logged_at::date as fuel_date,
      fl.total_cost,
      eq.asset_name
    from equipment.fuel_logs fl
    join equipment.equipment eq on eq.id = fl.equipment_id
    where fl.tenant_id = p_tenant_id
      and eq.current_project_id = p_project_id
      and fl.total_cost > 0
      and not exists (
        select 1 from finance.actual_costs
        where tenant_id = p_tenant_id
          and cost_source = 'equipment_fuel'
          and source_reference_id = fl.id
      )
  loop
    perform rpc_private.record_actual_cost(
      p_tenant_id,
      p_project_id,
      null,
      v_eq_cost_code_id,
      'equipment_fuel',
      v_rec.fuel_log_id,
      'FUEL-' || substring(v_rec.fuel_log_id::text, 1, 8),
      v_rec.total_cost,
      'USD',
      coalesce(v_rec.fuel_date, current_date),
      'Fuel cost for ' || v_rec.asset_name,
      p_request_id,
      p_correlation_id
    );
    v_equipment_costs := v_equipment_costs + v_rec.total_cost;
    v_inserted_count := v_inserted_count + 1;
  end loop;

  return jsonb_build_object(
    'success', true,
    'synced_records_count', v_inserted_count,
    'recognized_labour_cost', v_timesheet_costs,
    'recognized_equipment_cost', v_equipment_costs
  );
end;
$$;
alter function rpc_private.sync_project_actual_costs owner to m2_finance_owner;
-- RPC: create_progress_claim
create or replace function rpc_private.create_progress_claim(
  p_tenant_id uuid,
  p_project_id uuid,
  p_claim_number text,
  p_claim_period_start date,
  p_claim_period_end date,
  p_gross_amount numeric,
  p_retention_rate numeric default 0.05,
  p_notes text default null,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language plpgsql
security definer
set search_path = finance, projects, platform, iam, security, operations, pg_temp
as $$
declare
  v_user_id uuid;
  v_membership_id uuid;
  v_claim finance.progress_claims;
  v_retention_amt numeric(15, 2);
  v_net_amt numeric(15, 2);
  v_rate numeric(5, 4);
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'Active membership in tenant % required', p_tenant_id using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.manage_claims') then
    raise exception 'Permission finance.manage_claims required' using errcode = '42501';
  end if;

  if p_gross_amount <= 0 then
    raise exception 'Claim gross amount must be greater than zero' using errcode = '22000';
  end if;

  if p_claim_period_end < p_claim_period_start then
    raise exception 'Claim period end date cannot precede start date' using errcode = '22000';
  end if;

  if exists (select 1 from finance.progress_claims where tenant_id = p_tenant_id and claim_number = trim(p_claim_number)) then
    raise exception 'Claim number % already exists', trim(p_claim_number) using errcode = '23505';
  end if;

  v_rate := coalesce(p_retention_rate, 0.0500);
  v_retention_amt := round(p_gross_amount * v_rate, 2);
  v_net_amt := p_gross_amount - v_retention_amt;

  insert into finance.progress_claims (
    tenant_id,
    project_id,
    claim_number,
    claim_period_start,
    claim_period_end,
    gross_amount,
    retention_rate,
    retention_amount,
    net_claimed_amount,
    certified_amount,
    paid_amount,
    status,
    notes,
    created_by_user_id
  ) values (
    p_tenant_id,
    p_project_id,
    trim(p_claim_number),
    p_claim_period_start,
    p_claim_period_end,
    p_gross_amount,
    v_rate,
    v_retention_amt,
    v_net_amt,
    null,
    0.00,
    'draft',
    trim(p_notes),
    v_user_id
  )
  returning * into v_claim;

  -- Record audit event
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'finance', clock_timestamp(), v_user_id, v_membership_id,
    p_request_id, p_correlation_id, 'create_progress_claim', 'progress_claim', v_claim.id, 'success',
    jsonb_build_object(
      'claim_number', v_claim.claim_number,
      'gross_amount', p_gross_amount,
      'net_amount', v_net_amt,
      'retention_amount', v_retention_amt
    )
  );

  return jsonb_build_object(
    'id', v_claim.id,
    'tenant_id', v_claim.tenant_id,
    'project_id', v_claim.project_id,
    'claim_number', v_claim.claim_number,
    'claim_period_start', v_claim.claim_period_start,
    'claim_period_end', v_claim.claim_period_end,
    'gross_amount', v_claim.gross_amount,
    'retention_rate', v_claim.retention_rate,
    'retention_amount', v_claim.retention_amount,
    'net_claimed_amount', v_claim.net_claimed_amount,
    'certified_amount', v_claim.certified_amount,
    'paid_amount', v_claim.paid_amount,
    'status', v_claim.status,
    'notes', v_claim.notes,
    'created_at', v_claim.created_at
  );
end;
$$;
alter function rpc_private.create_progress_claim owner to m2_finance_owner;
-- RPC: certify_progress_claim
create or replace function rpc_private.certify_progress_claim(
  p_tenant_id uuid,
  p_claim_id uuid,
  p_certified_amount numeric,
  p_status text default 'certified',
  p_notes text default null,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language plpgsql
security definer
set search_path = finance, platform, iam, security, operations, pg_temp
as $$
declare
  v_user_id uuid;
  v_membership_id uuid;
  v_claim finance.progress_claims;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'Active membership in tenant % required', p_tenant_id using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.certify_claims') then
    raise exception 'Permission finance.certify_claims required' using errcode = '42501';
  end if;

  select * into v_claim
  from finance.progress_claims
  where id = p_claim_id and tenant_id = p_tenant_id;

  if v_claim.id is null then
    raise exception 'Progress claim not found' using errcode = 'P0002';
  end if;

  if p_certified_amount < 0 then
    raise exception 'Certified amount cannot be negative' using errcode = '22000';
  end if;

  update finance.progress_claims
  set certified_amount = p_certified_amount,
      status = case
        when p_status in ('certified', 'paid', 'disputed') then p_status
        else 'certified'
      end,
      certified_at = clock_timestamp(),
      paid_at = case when p_status = 'paid' then clock_timestamp() else paid_at end,
      paid_amount = case when p_status = 'paid' then p_certified_amount else paid_amount end,
      notes = coalesce(trim(p_notes), notes),
      updated_at = clock_timestamp()
  where id = p_claim_id
  returning * into v_claim;

  -- Record audit event
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'finance', clock_timestamp(), v_user_id, v_membership_id,
    p_request_id, p_correlation_id, 'certify_progress_claim', 'progress_claim', v_claim.id, 'success',
    jsonb_build_object(
      'claim_number', v_claim.claim_number,
      'certified_amount', p_certified_amount,
      'new_status', v_claim.status
    )
  );

  return jsonb_build_object(
    'id', v_claim.id,
    'tenant_id', v_claim.tenant_id,
    'project_id', v_claim.project_id,
    'claim_number', v_claim.claim_number,
    'gross_amount', v_claim.gross_amount,
    'certified_amount', v_claim.certified_amount,
    'status', v_claim.status,
    'certified_at', v_claim.certified_at
  );
end;
$$;
alter function rpc_private.certify_progress_claim owner to m2_finance_owner;
-- RPC: list_progress_claims
create or replace function rpc_private.list_progress_claims(
  p_tenant_id uuid,
  p_project_id uuid default null,
  p_status text default null
)
returns jsonb
language plpgsql
security definer
set search_path = finance, projects, platform, iam, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_res jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.read') then
    raise exception 'Permission finance.read required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'tenant_id', c.tenant_id,
      'project_id', c.project_id,
      'project_name', p.name,
      'claim_number', c.claim_number,
      'claim_period_start', c.claim_period_start,
      'claim_period_end', c.claim_period_end,
      'gross_amount', c.gross_amount,
      'retention_rate', c.retention_rate,
      'retention_amount', c.retention_amount,
      'net_claimed_amount', c.net_claimed_amount,
      'certified_amount', c.certified_amount,
      'paid_amount', c.paid_amount,
      'currency', c.currency,
      'status', c.status,
      'submitted_at', c.submitted_at,
      'certified_at', c.certified_at,
      'paid_at', c.paid_at,
      'notes', c.notes,
      'created_at', c.created_at
    ) order by c.created_at desc
  ), '[]'::jsonb)
  into v_res
  from finance.progress_claims c
  join projects.projects p on p.id = c.project_id
  where c.tenant_id = p_tenant_id
    and (p_project_id is null or c.project_id = p_project_id)
    and (p_status is null or c.status = p_status);

  return v_res;
end;
$$;
alter function rpc_private.list_progress_claims owner to m2_finance_owner;
-- RPC: get_project_financial_summary
create or replace function rpc_private.get_project_financial_summary(
  p_tenant_id uuid,
  p_project_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = finance, platform, iam, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_total_budget numeric(15, 2) := 0.00;
  v_total_contingency numeric(15, 2) := 0.00;
  v_total_committed numeric(15, 2) := 0.00;
  v_total_actual numeric(15, 2) := 0.00;
  v_total_claimed numeric(15, 2) := 0.00;
  v_total_certified numeric(15, 2) := 0.00;
  v_total_retention numeric(15, 2) := 0.00;
  v_categories jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.read') then
    raise exception 'Permission finance.read required' using errcode = '42501';
  end if;

  -- Calculate active budgets
  select
    coalesce(sum(baseline_amount), 0.00),
    coalesce(sum(contingency_amount), 0.00)
  into v_total_budget, v_total_contingency
  from finance.project_budgets
  where tenant_id = p_tenant_id
    and (p_project_id is null or project_id = p_project_id)
    and status in ('approved', 'draft');

  -- Calculate total committed
  select coalesce(sum(amount), 0.00) into v_total_committed
  from finance.cost_commitments
  where tenant_id = p_tenant_id
    and (p_project_id is null or project_id = p_project_id)
    and status != 'cancelled';

  -- Calculate total actual costs recognized
  select coalesce(sum(amount), 0.00) into v_total_actual
  from finance.actual_costs
  where tenant_id = p_tenant_id
    and (p_project_id is null or project_id = p_project_id);

  -- Calculate progress claims totals
  select
    coalesce(sum(gross_amount), 0.00),
    coalesce(sum(certified_amount), 0.00),
    coalesce(sum(retention_amount), 0.00)
  into v_total_claimed, v_total_certified, v_total_retention
  from finance.progress_claims
  where tenant_id = p_tenant_id
    and (p_project_id is null or project_id = p_project_id);

  -- Cost breakdown by category
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'category', cc.category,
      'budgeted', coalesce(sum(l.original_amount), 0.00),
      'actual', coalesce(sum(l.actual_amount), 0.00)
    )
  ), '[]'::jsonb) into v_categories
  from finance.cost_codes cc
  left join finance.budget_lines l on l.cost_code_id = cc.id and l.tenant_id = p_tenant_id
  where cc.tenant_id = p_tenant_id
  group by cc.category;

  return jsonb_build_object(
    'total_budget', v_total_budget,
    'total_contingency', v_total_contingency,
    'revised_budget', (v_total_budget + v_total_contingency),
    'total_committed', v_total_committed,
    'total_actual', v_total_actual,
    'variance', ((v_total_budget + v_total_contingency) - v_total_actual),
    'total_claimed', v_total_claimed,
    'total_certified', v_total_certified,
    'total_retention_withheld', v_total_retention,
    'cost_categories', v_categories
  );
end;
$$;
alter function rpc_private.get_project_financial_summary owner to m2_finance_owner;
-- 7. Public PostgREST Wrapper Functions

create or replace function public.create_cost_code(
  p_tenant_id uuid,
  p_code text,
  p_name text,
  p_category text,
  p_description text default null,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select rpc_private.create_cost_code(
    p_tenant_id, p_code, p_name, p_category, p_description, p_request_id, p_correlation_id
  );
$$;
create or replace function public.list_cost_codes(
  p_tenant_id uuid,
  p_category text default null
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select rpc_private.list_cost_codes(p_tenant_id, p_category);
$$;
create or replace function public.create_project_budget(
  p_tenant_id uuid,
  p_project_id uuid,
  p_budget_code text,
  p_title text,
  p_currency text default 'USD',
  p_contingency_amount numeric default 0.00,
  p_notes text default null,
  p_lines jsonb default '[]'::jsonb,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select rpc_private.create_project_budget(
    p_tenant_id, p_project_id, p_budget_code, p_title, p_currency,
    p_contingency_amount, p_notes, p_lines, p_request_id, p_correlation_id
  );
$$;
create or replace function public.approve_project_budget(
  p_tenant_id uuid,
  p_budget_id uuid,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select rpc_private.approve_project_budget(
    p_tenant_id, p_budget_id, p_request_id, p_correlation_id
  );
$$;
create or replace function public.list_project_budgets(
  p_tenant_id uuid,
  p_project_id uuid default null,
  p_status text default null
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select rpc_private.list_project_budgets(p_tenant_id, p_project_id, p_status);
$$;
create or replace function public.get_budget_detail(
  p_tenant_id uuid,
  p_budget_id uuid
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select rpc_private.get_budget_detail(p_tenant_id, p_budget_id);
$$;
create or replace function public.record_actual_cost(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_cost_code_id uuid default null,
  p_cost_source text default 'direct_expense',
  p_source_reference_id uuid default null,
  p_source_reference_code text default null,
  p_amount numeric default 0.00,
  p_currency text default 'USD',
  p_date date default current_date,
  p_description text default 'Cost Recognized',
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select rpc_private.record_actual_cost(
    p_tenant_id, p_project_id, p_site_id, p_cost_code_id, p_cost_source,
    p_source_reference_id, p_source_reference_code, p_amount, p_currency,
    p_date, p_description, p_request_id, p_correlation_id
  );
$$;
create or replace function public.sync_project_actual_costs(
  p_tenant_id uuid,
  p_project_id uuid,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select rpc_private.sync_project_actual_costs(
    p_tenant_id, p_project_id, p_request_id, p_correlation_id
  );
$$;
create or replace function public.create_progress_claim(
  p_tenant_id uuid,
  p_project_id uuid,
  p_claim_number text,
  p_claim_period_start date,
  p_claim_period_end date,
  p_gross_amount numeric,
  p_retention_rate numeric default 0.05,
  p_notes text default null,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select rpc_private.create_progress_claim(
    p_tenant_id, p_project_id, p_claim_number, p_claim_period_start,
    p_claim_period_end, p_gross_amount, p_retention_rate, p_notes,
    p_request_id, p_correlation_id
  );
$$;
create or replace function public.certify_progress_claim(
  p_tenant_id uuid,
  p_claim_id uuid,
  p_certified_amount numeric,
  p_status text default 'certified',
  p_notes text default null,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select rpc_private.certify_progress_claim(
    p_tenant_id, p_claim_id, p_certified_amount, p_status,
    p_notes, p_request_id, p_correlation_id
  );
$$;
create or replace function public.list_progress_claims(
  p_tenant_id uuid,
  p_project_id uuid default null,
  p_status text default null
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select rpc_private.list_progress_claims(p_tenant_id, p_project_id, p_status);
$$;
create or replace function public.get_project_financial_summary(
  p_tenant_id uuid,
  p_project_id uuid default null
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select rpc_private.get_project_financial_summary(p_tenant_id, p_project_id);
$$;
-- Grant execution of public RPCs to authenticated
grant execute on function public.create_cost_code(uuid, text, text, text, text, uuid, uuid) to authenticated, service_role;
grant execute on function public.list_cost_codes(uuid, text) to authenticated, service_role;
grant execute on function public.create_project_budget(uuid, uuid, text, text, text, numeric, text, jsonb, uuid, uuid) to authenticated, service_role;
grant execute on function public.approve_project_budget(uuid, uuid, uuid, uuid) to authenticated, service_role;
grant execute on function public.list_project_budgets(uuid, uuid, text) to authenticated, service_role;
grant execute on function public.get_budget_detail(uuid, uuid) to authenticated, service_role;
grant execute on function public.record_actual_cost(uuid, uuid, uuid, uuid, text, uuid, text, numeric, text, date, text, uuid, uuid) to authenticated, service_role;
grant execute on function public.sync_project_actual_costs(uuid, uuid, uuid, uuid) to authenticated, service_role;
grant execute on function public.create_progress_claim(uuid, uuid, text, date, date, numeric, numeric, text, uuid, uuid) to authenticated, service_role;
grant execute on function public.certify_progress_claim(uuid, uuid, numeric, text, text, uuid, uuid) to authenticated, service_role;
grant execute on function public.list_progress_claims(uuid, uuid, text) to authenticated, service_role;
grant execute on function public.get_project_financial_summary(uuid, uuid) to authenticated, service_role;
