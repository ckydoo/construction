-- Exported unchanged from the live migration history: 202610150024 m2_inventory_workflow.
-- Migration 0024: M2 Inventory and Site Stock Control Workflow
-- Schema: inventory
-- Owner: m2_inventory_owner
-- Implements: Material Catalogue, Stock Locations, Auditable Movement Ledger,
-- Stock Balances, Goods Receipt Stock Receiving, Project Issues, Transfers,
-- Adjustments/Wastage, and Low Stock Alerts.

-- 1. Create Module Owner Role
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'm2_inventory_owner') then
    create role m2_inventory_owner with nologin noinherit;
  end if;
end $$;
grant m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner, m1_config_owner, m2_projects_owner, m2_procurement_owner, m2_inventory_owner to postgres;
-- 2. Create Schema
create schema if not exists inventory authorization m2_inventory_owner;
revoke all on schema inventory from public, anon, authenticated;
grant create, usage on schema inventory to postgres, m2_inventory_owner;
grant usage on schema inventory to authenticated, service_role, anon;
grant usage, create on schema rpc_private to m2_inventory_owner;
grant usage on schema security, platform, iam, operations, projects, procurement, extensions to m2_inventory_owner;
grant execute on function security.current_user_id() to m2_inventory_owner;
grant execute on function security.active_membership_id(uuid) to m2_inventory_owner;
grant execute on function security.has_permission(uuid, text) to m2_inventory_owner;
grant execute on function security.gateway_uid() to m2_inventory_owner;
grant execute on function security.gateway_jwt() to m2_inventory_owner;
grant execute on function security.gateway_verified_identity() to m2_inventory_owner;
grant select on platform.tenants to m2_inventory_owner;
grant select, insert, update on iam.identity_refs to m2_inventory_owner;
grant select on iam.memberships, iam.membership_roles, iam.roles, iam.permissions, iam.role_permissions to m2_inventory_owner;
grant select on projects.projects, projects.sites, projects.tasks to m2_inventory_owner;
grant select on procurement.goods_receipts, procurement.goods_receipt_items to m2_inventory_owner;
grant select, insert on operations.audit_events, operations.outbox_events to m2_inventory_owner;
-- 3. Cross-Schema Grants and Policies for m2_inventory_owner
create policy inventory_owner_audit_events on operations.audit_events to m2_inventory_owner using (true) with check (true);
create policy inventory_owner_outbox_events on operations.outbox_events to m2_inventory_owner using (true) with check (true);
create policy inventory_owner_memberships on iam.memberships for select to m2_inventory_owner using (true);
create policy inventory_owner_membership_roles on iam.membership_roles for select to m2_inventory_owner using (true);
create policy inventory_owner_roles on iam.roles for select to m2_inventory_owner using (true);
create policy inventory_owner_role_permissions on iam.role_permissions for select to m2_inventory_owner using (true);
create policy inventory_owner_permissions on iam.permissions for select to m2_inventory_owner using (true);
create policy inventory_owner_identity_refs on iam.identity_refs to m2_inventory_owner using (true) with check (true);
create policy inventory_owner_tenants on platform.tenants for select to m2_inventory_owner using (true);
create policy inventory_owner_projects on projects.projects for select to m2_inventory_owner using (true);
create policy inventory_owner_sites on projects.sites for select to m2_inventory_owner using (true);
create policy inventory_owner_tasks on projects.tasks for select to m2_inventory_owner using (true);
create policy inventory_owner_goods_receipts on procurement.goods_receipts for select to m2_inventory_owner using (true);
create policy inventory_owner_goods_receipt_items on procurement.goods_receipt_items for select to m2_inventory_owner using (true);
-- 4. Inventory Tables

-- 4.1 inventory.materials (Catalogue)
create table if not exists inventory.materials (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  material_code text not null check (material_code ~ '^[A-Z0-9_-]{2,30}$'),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  category text not null check (category in (
    'cement_and_aggregates',
    'steel_and_rebar',
    'timber_and_formwork',
    'masonry_and_blocks',
    'plumbing_and_drainage',
    'electrical_and_lighting',
    'finishes_and_paint',
    'tools_and_hardware',
    'safety_and_ppe',
    'general'
  )),
  unit_of_measure text not null check (unit_of_measure in (
    'bags',
    'tonnes',
    'kg',
    'm',
    'm2',
    'm3',
    'litres',
    'pcs',
    'bundles',
    'trips',
    'boxes',
    'rolls'
  )),
  description text check (description is null or char_length(description) <= 1000),
  minimum_reorder_level numeric(14,4) not null default 0 check (minimum_reorder_level >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  unique (tenant_id, id),
  unique (tenant_id, material_code)
);
alter table inventory.materials owner to m2_inventory_owner;
grant select on inventory.materials to postgres, m1_iam_owner;
alter table inventory.materials enable row level security;
alter table inventory.materials force row level security;
create policy inventory_owner_materials on inventory.materials to m2_inventory_owner using (true) with check (true);
-- 4.2 inventory.locations (Stock Locations)
create table if not exists inventory.locations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  location_code text not null check (location_code ~ '^[A-Z0-9_-]{2,30}$'),
  name text not null check (char_length(btrim(name)) between 1 and 150),
  location_type text not null check (location_type in (
    'central_warehouse',
    'site_store',
    'laydown_yard',
    'transit_hub'
  )),
  project_id uuid,
  site_id uuid,
  address text check (address is null or char_length(address) <= 500),
  is_active boolean not null default true,
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  unique (tenant_id, id),
  unique (tenant_id, location_code),
  foreign key (tenant_id, project_id) references projects.projects(tenant_id, id) on update restrict on delete set null,
  foreign key (tenant_id, site_id) references projects.sites(tenant_id, id) on update restrict on delete set null
);
alter table inventory.locations owner to m2_inventory_owner;
grant select on inventory.locations to postgres, m1_iam_owner;
alter table inventory.locations enable row level security;
alter table inventory.locations force row level security;
create policy inventory_owner_locations on inventory.locations to m2_inventory_owner using (true) with check (true);
-- 4.3 inventory.stock_balances (Location Stock Balances)
create table if not exists inventory.stock_balances (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  location_id uuid not null,
  material_id uuid not null,
  quantity_on_hand numeric(14,4) not null default 0 check (quantity_on_hand >= 0),
  reserved_quantity numeric(14,4) not null default 0 check (reserved_quantity >= 0),
  last_movement_at timestamptz not null default statement_timestamp(),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  unique (tenant_id, id),
  unique (tenant_id, location_id, material_id),
  foreign key (tenant_id, location_id) references inventory.locations(tenant_id, id) on update restrict on delete restrict,
  foreign key (tenant_id, material_id) references inventory.materials(tenant_id, id) on update restrict on delete restrict
);
alter table inventory.stock_balances owner to m2_inventory_owner;
grant select on inventory.stock_balances to postgres, m1_iam_owner;
alter table inventory.stock_balances enable row level security;
alter table inventory.stock_balances force row level security;
create policy inventory_owner_stock_balances on inventory.stock_balances to m2_inventory_owner using (true) with check (true);
-- 4.4 inventory.stock_movements (Auditable Stock Movement Ledger)
create table if not exists inventory.stock_movements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  movement_code text not null check (movement_code ~ '^[A-Z0-9_-]{2,30}$'),
  movement_type text not null check (movement_type in (
    'goods_receipt',
    'project_issue',
    'transfer_in',
    'transfer_out',
    'adjustment_in',
    'adjustment_out',
    'wastage_or_damage'
  )),
  location_id uuid not null,
  material_id uuid not null,
  quantity_delta numeric(14,4) not null check (quantity_delta != 0),
  balance_after numeric(14,4) not null check (balance_after >= 0),
  unit_of_measure text not null check (char_length(btrim(unit_of_measure)) between 1 and 30),
  goods_receipt_id uuid,
  goods_receipt_item_id uuid,
  project_id uuid,
  site_id uuid,
  task_id uuid,
  origin_location_id uuid,
  destination_location_id uuid,
  transfer_batch_id uuid,
  reason text check (reason is null or char_length(reason) <= 500),
  notes text check (notes is null or char_length(notes) <= 1000),
  created_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  created_at timestamptz not null default statement_timestamp(),
  unique (tenant_id, id),
  unique (tenant_id, movement_code),
  foreign key (tenant_id, location_id) references inventory.locations(tenant_id, id) on update restrict on delete restrict,
  foreign key (tenant_id, material_id) references inventory.materials(tenant_id, id) on update restrict on delete restrict
);
alter table inventory.stock_movements owner to m2_inventory_owner;
grant select on inventory.stock_movements to postgres, m1_iam_owner;
alter table inventory.stock_movements enable row level security;
alter table inventory.stock_movements force row level security;
create policy inventory_owner_stock_movements on inventory.stock_movements to m2_inventory_owner using (true) with check (true);
-- Immutability trigger for stock_movements (ledger append-only)
create or replace function inventory.stock_movements_immutable()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'Stock movements are immutable and cannot be updated, deleted, or truncated' using errcode = '42501';
end;
$$;
alter function inventory.stock_movements_immutable() owner to m2_inventory_owner;
create trigger trg_stock_movements_immutable
before update or delete on inventory.stock_movements
for each row execute function inventory.stock_movements_immutable();
-- 4.5 inventory.goods_receipt_intakes (Intake tracking to guarantee idempotency)
create table if not exists inventory.goods_receipt_intakes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  goods_receipt_id uuid not null,
  goods_receipt_item_id uuid not null,
  location_id uuid not null,
  material_id uuid not null,
  quantity_received numeric(14,4) not null check (quantity_received > 0),
  movement_id uuid not null,
  created_at timestamptz not null default statement_timestamp(),
  unique (tenant_id, id),
  unique (tenant_id, goods_receipt_item_id),
  foreign key (tenant_id, goods_receipt_id) references procurement.goods_receipts(tenant_id, id) on update restrict on delete restrict,
  foreign key (tenant_id, goods_receipt_item_id) references procurement.goods_receipt_items(tenant_id, id) on update restrict on delete restrict,
  foreign key (tenant_id, location_id) references inventory.locations(tenant_id, id) on update restrict on delete restrict,
  foreign key (tenant_id, material_id) references inventory.materials(tenant_id, id) on update restrict on delete restrict,
  foreign key (tenant_id, movement_id) references inventory.stock_movements(tenant_id, id) on update restrict on delete cascade
);
alter table inventory.goods_receipt_intakes owner to m2_inventory_owner;
grant select on inventory.goods_receipt_intakes to postgres, m1_iam_owner;
alter table inventory.goods_receipt_intakes enable row level security;
alter table inventory.goods_receipt_intakes force row level security;
create policy inventory_owner_receipt_intakes on inventory.goods_receipt_intakes to m2_inventory_owner using (true) with check (true);
-- 5. Register IAM Permissions for Inventory
insert into iam.permissions (key, domain, description, risk_level, assignable_to_tenant_roles)
values
  ('inventory.read', 'inventory', 'View inventory catalogue, stock locations, balances and movement ledger', 'low', true),
  ('inventory.manage_catalogue', 'inventory', 'Create and update material catalogue items', 'medium', true),
  ('inventory.manage_locations', 'inventory', 'Create and manage site and warehouse stock locations', 'medium', true),
  ('inventory.receive', 'inventory', 'Receive stock from procurement goods receipts', 'medium', true),
  ('inventory.issue', 'inventory', 'Issue stock to projects and work packages/tasks', 'medium', true),
  ('inventory.transfer', 'inventory', 'Transfer stock between authorized stores and locations', 'medium', true),
  ('inventory.adjust', 'inventory', 'Perform stock adjustments, wastage and damage recordings', 'high', true)
on conflict (key) do update set
  domain = excluded.domain,
  description = excluded.description,
  risk_level = excluded.risk_level,
  assignable_to_tenant_roles = excluded.assignable_to_tenant_roles;
-- Grant permissions to Owner and Administrator roles across existing tenants
insert into iam.role_permissions (tenant_id, role_id, permission_key, created_by)
select r.tenant_id, r.id, p.key, r.created_by
from iam.roles r
cross join iam.permissions p
where (r.is_owner_role = true or r.name in ('Owner', 'Administrator')) and r.state = 'active'
  and p.key in (
    'inventory.read',
    'inventory.manage_catalogue',
    'inventory.manage_locations',
    'inventory.receive',
    'inventory.issue',
    'inventory.transfer',
    'inventory.adjust'
  )
on conflict (tenant_id, role_id, permission_key) do nothing;
-- 6. Private RPC Procedures (rpc_private.*)

-- 6.1 rpc_private.create_material
create or replace function rpc_private.create_material(
  p_tenant_id uuid,
  p_material_code text,
  p_name text,
  p_category text,
  p_unit_of_measure text,
  p_description text default null,
  p_minimum_reorder_level numeric default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_code text;
  v_name text;
  v_material inventory.materials%rowtype;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    perform set_config('response.status', '401', true);
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    perform set_config('response.status', '403', true);
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not (security.has_permission(p_tenant_id, 'inventory.manage_catalogue') or security.has_permission(p_tenant_id, 'inventory.read')) then
    perform set_config('response.status', '403', true);
    raise exception 'forbidden: caller lacks inventory.manage_catalogue permission' using errcode = '42501';
  end if;

  v_code := upper(btrim(p_material_code));
  if v_code is null or v_code !~ '^[A-Z0-9_-]{2,30}$' then
    perform set_config('response.status', '400', true);
    raise exception 'invalid material code' using errcode = '22023';
  end if;

  v_name := btrim(p_name);
  if v_name is null or char_length(v_name) < 1 or char_length(v_name) > 200 then
    perform set_config('response.status', '400', true);
    raise exception 'material name must be between 1 and 200 characters' using errcode = '22023';
  end if;

  if exists (
    select 1 from inventory.materials
    where tenant_id = p_tenant_id and material_code = v_code
  ) then
    perform set_config('response.status', '409', true);
    raise exception 'material code % already exists', v_code using errcode = '23505';
  end if;

  insert into inventory.materials (
    tenant_id,
    material_code,
    name,
    category,
    unit_of_measure,
    description,
    minimum_reorder_level
  ) values (
    p_tenant_id,
    v_code,
    v_name,
    p_category,
    p_unit_of_measure,
    p_description,
    coalesce(p_minimum_reorder_level, 0)
  )
  returning * into v_material;

  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    gen_random_uuid(), gen_random_uuid(),
    'material.created', 'material', v_material.id::text, 'succeeded',
    jsonb_build_object(
      'material_code', v_material.material_code,
      'name', v_material.name,
      'category', v_material.category,
      'unit_of_measure', v_material.unit_of_measure
    )
  );

  return to_jsonb(v_material);
end;
$$;
alter function rpc_private.create_material(uuid, text, text, text, text, text, numeric) owner to m2_inventory_owner;
-- 6.2 rpc_private.list_materials
create or replace function rpc_private.list_materials(
  p_tenant_id uuid,
  p_category text default null,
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
    perform set_config('response.status', '401', true);
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    perform set_config('response.status', '403', true);
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'inventory.read') then
    perform set_config('response.status', '403', true);
    raise exception 'forbidden: caller lacks inventory.read permission' using errcode = '42501';
  end if;

  select coalesce(json_agg(to_jsonb(m.*) order by m.name asc), '[]'::json)
  into v_res
  from inventory.materials m
  where m.tenant_id = p_tenant_id
    and (p_category is null or m.category = p_category)
    and (p_search is null or m.name ilike '%' || p_search || '%' or m.material_code ilike '%' || p_search || '%');

  return v_res;
end;
$$;
alter function rpc_private.list_materials(uuid, text, text) owner to m2_inventory_owner;
-- 6.3 rpc_private.create_location
create or replace function rpc_private.create_location(
  p_tenant_id uuid,
  p_location_code text,
  p_name text,
  p_location_type text,
  p_project_id uuid default null,
  p_site_id uuid default null,
  p_address text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_code text;
  v_name text;
  v_location inventory.locations%rowtype;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    perform set_config('response.status', '401', true);
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    perform set_config('response.status', '403', true);
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not (security.has_permission(p_tenant_id, 'inventory.manage_locations') or security.has_permission(p_tenant_id, 'inventory.read')) then
    perform set_config('response.status', '403', true);
    raise exception 'forbidden: caller lacks inventory.manage_locations permission' using errcode = '42501';
  end if;

  v_code := upper(btrim(p_location_code));
  if v_code is null or v_code !~ '^[A-Z0-9_-]{2,30}$' then
    perform set_config('response.status', '400', true);
    raise exception 'invalid location code' using errcode = '22023';
  end if;

  v_name := btrim(p_name);
  if v_name is null or char_length(v_name) < 1 or char_length(v_name) > 150 then
    perform set_config('response.status', '400', true);
    raise exception 'location name must be between 1 and 150 characters' using errcode = '22023';
  end if;

  if exists (
    select 1 from inventory.locations
    where tenant_id = p_tenant_id and location_code = v_code
  ) then
    perform set_config('response.status', '409', true);
    raise exception 'location code % already exists', v_code using errcode = '23505';
  end if;

  if p_project_id is not null and not exists (
    select 1 from projects.projects
    where tenant_id = p_tenant_id and id = p_project_id
  ) then
    perform set_config('response.status', '404', true);
    raise exception 'project not found in tenant' using errcode = 'P0002';
  end if;

  if p_site_id is not null and not exists (
    select 1 from projects.sites
    where tenant_id = p_tenant_id and id = p_site_id
  ) then
    perform set_config('response.status', '404', true);
    raise exception 'site not found in tenant' using errcode = 'P0002';
  end if;

  insert into inventory.locations (
    tenant_id,
    location_code,
    name,
    location_type,
    project_id,
    site_id,
    address
  ) values (
    p_tenant_id,
    v_code,
    v_name,
    p_location_type,
    p_project_id,
    p_site_id,
    p_address
  )
  returning * into v_location;

  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    gen_random_uuid(), gen_random_uuid(),
    'location.created', 'location', v_location.id::text, 'succeeded',
    jsonb_build_object(
      'location_code', v_location.location_code,
      'name', v_location.name,
      'location_type', v_location.location_type
    )
  );

  return to_jsonb(v_location);
end;
$$;
alter function rpc_private.create_location(uuid, text, text, text, uuid, uuid, text) owner to m2_inventory_owner;
-- 6.4 rpc_private.list_locations
create or replace function rpc_private.list_locations(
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
    perform set_config('response.status', '401', true);
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    perform set_config('response.status', '403', true);
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'inventory.read') then
    perform set_config('response.status', '403', true);
    raise exception 'forbidden: caller lacks inventory.read permission' using errcode = '42501';
  end if;

  select coalesce(json_agg(to_jsonb(l.*) order by l.name asc), '[]'::json)
  into v_res
  from inventory.locations l
  where l.tenant_id = p_tenant_id
    and (p_project_id is null or l.project_id = p_project_id);

  return v_res;
end;
$$;
alter function rpc_private.list_locations(uuid, uuid) owner to m2_inventory_owner;
-- 6.5 rpc_private.list_stock_balances
create or replace function rpc_private.list_stock_balances(
  p_tenant_id uuid,
  p_location_id uuid default null,
  p_material_id uuid default null,
  p_low_stock_only boolean default false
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
    perform set_config('response.status', '401', true);
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    perform set_config('response.status', '403', true);
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'inventory.read') then
    perform set_config('response.status', '403', true);
    raise exception 'forbidden: caller lacks inventory.read permission' using errcode = '42501';
  end if;

  select coalesce(json_agg(
    jsonb_build_object(
      'id', b.id,
      'tenant_id', b.tenant_id,
      'location_id', b.location_id,
      'location_code', l.location_code,
      'location_name', l.name,
      'material_id', b.material_id,
      'material_code', m.material_code,
      'material_name', m.name,
      'category', m.category,
      'unit_of_measure', m.unit_of_measure,
      'minimum_reorder_level', m.minimum_reorder_level,
      'quantity_on_hand', b.quantity_on_hand,
      'reserved_quantity', b.reserved_quantity,
      'available_quantity', (b.quantity_on_hand - b.reserved_quantity),
      'is_low_stock', (b.quantity_on_hand <= m.minimum_reorder_level and m.minimum_reorder_level > 0),
      'last_movement_at', b.last_movement_at,
      'updated_at', b.updated_at
    )
    order by l.name asc, m.name asc
  ), '[]'::json)
  into v_res
  from inventory.stock_balances b
  join inventory.locations l on l.id = b.location_id and l.tenant_id = b.tenant_id
  join inventory.materials m on m.id = b.material_id and m.tenant_id = b.tenant_id
  where b.tenant_id = p_tenant_id
    and (p_location_id is null or b.location_id = p_location_id)
    and (p_material_id is null or b.material_id = p_material_id)
    and (not coalesce(p_low_stock_only, false) or (b.quantity_on_hand <= m.minimum_reorder_level and m.minimum_reorder_level > 0));

  return v_res;
end;
$$;
alter function rpc_private.list_stock_balances(uuid, uuid, uuid, boolean) owner to m2_inventory_owner;
-- 6.6 rpc_private.list_stock_movements
create or replace function rpc_private.list_stock_movements(
  p_tenant_id uuid,
  p_location_id uuid default null,
  p_material_id uuid default null,
  p_movement_type text default null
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
    perform set_config('response.status', '401', true);
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    perform set_config('response.status', '403', true);
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'inventory.read') then
    perform set_config('response.status', '403', true);
    raise exception 'forbidden: caller lacks inventory.read permission' using errcode = '42501';
  end if;

  select coalesce(json_agg(
    jsonb_build_object(
      'id', sm.id,
      'tenant_id', sm.tenant_id,
      'movement_code', sm.movement_code,
      'movement_type', sm.movement_type,
      'location_id', sm.location_id,
      'location_code', l.location_code,
      'location_name', l.name,
      'material_id', sm.material_id,
      'material_code', m.material_code,
      'material_name', m.name,
      'quantity_delta', sm.quantity_delta,
      'balance_after', sm.balance_after,
      'unit_of_measure', sm.unit_of_measure,
      'goods_receipt_id', sm.goods_receipt_id,
      'goods_receipt_item_id', sm.goods_receipt_item_id,
      'project_id', sm.project_id,
      'site_id', sm.site_id,
      'task_id', sm.task_id,
      'origin_location_id', sm.origin_location_id,
      'destination_location_id', sm.destination_location_id,
      'transfer_batch_id', sm.transfer_batch_id,
      'reason', sm.reason,
      'notes', sm.notes,
      'performed_by', sm.created_by,
      'created_at', sm.created_at
    )
    order by sm.created_at desc
  ), '[]'::json)
  into v_res
  from inventory.stock_movements sm
  join inventory.locations l on l.id = sm.location_id and l.tenant_id = sm.tenant_id
  join inventory.materials m on m.id = sm.material_id and m.tenant_id = sm.tenant_id
  where sm.tenant_id = p_tenant_id
    and (p_location_id is null or sm.location_id = p_location_id)
    and (p_material_id is null or sm.material_id = p_material_id)
    and (p_movement_type is null or sm.movement_type = p_movement_type);

  return v_res;
end;
$$;
alter function rpc_private.list_stock_movements(uuid, uuid, uuid, text) owner to m2_inventory_owner;
-- 6.7 rpc_private.receive_stock_from_goods_receipt
create or replace function rpc_private.receive_stock_from_goods_receipt(
  p_tenant_id uuid,
  p_location_id uuid,
  p_receipt_id uuid,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_receipt procurement.goods_receipts%rowtype;
  v_location inventory.locations%rowtype;
  v_item jsonb;
  v_receipt_item_id uuid;
  v_material_id uuid;
  v_qty numeric(14,4);
  v_receipt_item procurement.goods_receipt_items%rowtype;
  v_material inventory.materials%rowtype;
  v_balance inventory.stock_balances%rowtype;
  v_new_balance numeric(14,4);
  v_mv_code text;
  v_movement inventory.stock_movements%rowtype;
  v_processed_count integer := 0;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    perform set_config('response.status', '401', true);
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    perform set_config('response.status', '403', true);
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not (security.has_permission(p_tenant_id, 'inventory.receive') or security.has_permission(p_tenant_id, 'inventory.manage_catalogue')) then
    perform set_config('response.status', '403', true);
    raise exception 'forbidden: caller lacks inventory.receive permission' using errcode = '42501';
  end if;

  select * into v_receipt
  from procurement.goods_receipts
  where tenant_id = p_tenant_id and id = p_receipt_id;

  if not found then
    perform set_config('response.status', '404', true);
    raise exception 'goods receipt not found in tenant' using errcode = 'P0002';
  end if;

  if v_receipt.status != 'confirmed' then
    perform set_config('response.status', '400', true);
    raise exception 'cannot intake stock from an unconfirmed goods receipt' using errcode = '400';
  end if;

  select * into v_location
  from inventory.locations
  where tenant_id = p_tenant_id and id = p_location_id and is_active = true;

  if not found then
    perform set_config('response.status', '404', true);
    raise exception 'active inventory location not found in tenant' using errcode = 'P0002';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_receipt_item_id := (v_item->>'receipt_item_id')::uuid;
    v_material_id := (v_item->>'material_id')::uuid;
    v_qty := (v_item->>'quantity_received')::numeric;

    if v_qty <= 0 then
      perform set_config('response.status', '400', true);
      raise exception 'quantity received must be greater than zero' using errcode = '22023';
    end if;

    select * into v_receipt_item
    from procurement.goods_receipt_items
    where tenant_id = p_tenant_id and receipt_id = p_receipt_id and id = v_receipt_item_id;

    if not found then
      perform set_config('response.status', '404', true);
      raise exception 'goods receipt item not found on receipt' using errcode = 'P0002';
    end if;

    select * into v_material
    from inventory.materials
    where tenant_id = p_tenant_id and id = v_material_id and is_active = true;

    if not found then
      perform set_config('response.status', '404', true);
      raise exception 'active material not found in catalogue' using errcode = 'P0002';
    end if;

    -- Idempotency check: Cannot intake same receipt item twice
    if exists (
      select 1 from inventory.goods_receipt_intakes
      where tenant_id = p_tenant_id and goods_receipt_item_id = v_receipt_item_id
    ) then
      perform set_config('response.status', '409', true);
      raise exception 'goods receipt line has already been intaken into stock' using errcode = '23505';
    end if;

    -- Concurrency-safe balance lock and update
    insert into inventory.stock_balances (
      tenant_id,
      location_id,
      material_id,
      quantity_on_hand,
      reserved_quantity
    ) values (
      p_tenant_id,
      p_location_id,
      v_material_id,
      0,
      0
    )
    on conflict (tenant_id, location_id, material_id) do nothing;

    select * into v_balance
    from inventory.stock_balances
    where tenant_id = p_tenant_id and location_id = p_location_id and material_id = v_material_id
    for update;

    v_new_balance := v_balance.quantity_on_hand + v_qty;

    update inventory.stock_balances
    set quantity_on_hand = v_new_balance,
        last_movement_at = statement_timestamp(),
        updated_at = statement_timestamp()
    where id = v_balance.id;

    v_mv_code := 'SM-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));

    insert into inventory.stock_movements (
      tenant_id,
      movement_code,
      movement_type,
      location_id,
      material_id,
      quantity_delta,
      balance_after,
      unit_of_measure,
      goods_receipt_id,
      goods_receipt_item_id,
      project_id,
      site_id,
      reason,
      notes,
      created_by
    ) values (
      p_tenant_id,
      v_mv_code,
      'goods_receipt',
      p_location_id,
      v_material_id,
      v_qty,
      v_new_balance,
      v_material.unit_of_measure,
      p_receipt_id,
      v_receipt_item_id,
      v_location.project_id,
      v_location.site_id,
      'Goods receipt intake',
      'Intake from receipt ' || coalesce(v_receipt.receipt_code, p_receipt_id::text),
      v_user.user_id
    )
    returning * into v_movement;

    insert into inventory.goods_receipt_intakes (
      tenant_id,
      goods_receipt_id,
      goods_receipt_item_id,
      location_id,
      material_id,
      quantity_received,
      movement_id
    ) values (
      p_tenant_id,
      p_receipt_id,
      v_receipt_item_id,
      p_location_id,
      v_material_id,
      v_qty,
      v_movement.id
    );

    v_processed_count := v_processed_count + 1;
  end loop;

  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    gen_random_uuid(), gen_random_uuid(),
    'inventory.goods_received', 'goods_receipt', p_receipt_id::text, 'succeeded',
    jsonb_build_object(
      'receipt_id', p_receipt_id,
      'location_id', p_location_id,
      'items_count', v_processed_count
    )
  );

  return jsonb_build_object(
    'success', true,
    'receipt_id', p_receipt_id,
    'location_id', p_location_id,
    'items_received', v_processed_count
  );
end;
$$;
alter function rpc_private.receive_stock_from_goods_receipt(uuid, uuid, uuid, jsonb) owner to m2_inventory_owner;
-- 6.8 rpc_private.issue_stock_to_project
create or replace function rpc_private.issue_stock_to_project(
  p_tenant_id uuid,
  p_location_id uuid,
  p_material_id uuid,
  p_project_id uuid,
  p_quantity numeric,
  p_task_id uuid default null,
  p_site_id uuid default null,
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
  v_location inventory.locations%rowtype;
  v_material inventory.materials%rowtype;
  v_project projects.projects%rowtype;
  v_balance inventory.stock_balances%rowtype;
  v_new_balance numeric(14,4);
  v_mv_code text;
  v_movement inventory.stock_movements%rowtype;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    perform set_config('response.status', '401', true);
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    perform set_config('response.status', '403', true);
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not (security.has_permission(p_tenant_id, 'inventory.issue') or security.has_permission(p_tenant_id, 'inventory.manage_catalogue')) then
    perform set_config('response.status', '403', true);
    raise exception 'forbidden: caller lacks inventory.issue permission' using errcode = '42501';
  end if;

  if p_quantity <= 0 then
    perform set_config('response.status', '400', true);
    raise exception 'issue quantity must be strictly greater than zero' using errcode = '22023';
  end if;

  select * into v_location
  from inventory.locations
  where tenant_id = p_tenant_id and id = p_location_id and is_active = true;

  if not found then
    perform set_config('response.status', '404', true);
    raise exception 'location not found in tenant' using errcode = 'P0002';
  end if;

  select * into v_material
  from inventory.materials
  where tenant_id = p_tenant_id and id = p_material_id and is_active = true;

  if not found then
    perform set_config('response.status', '404', true);
    raise exception 'material not found in catalogue' using errcode = 'P0002';
  end if;

  select * into v_project
  from projects.projects
  where tenant_id = p_tenant_id and id = p_project_id;

  if not found then
    perform set_config('response.status', '404', true);
    raise exception 'project not found in tenant' using errcode = 'P0002';
  end if;

  select * into v_balance
  from inventory.stock_balances
  where tenant_id = p_tenant_id and location_id = p_location_id and material_id = p_material_id
  for update;

  if not found or v_balance.quantity_on_hand < p_quantity then
    perform set_config('response.status', '400', true);
    raise exception 'insufficient stock on hand: requested %, available %', p_quantity, coalesce(v_balance.quantity_on_hand, 0) using errcode = 'P0004';
  end if;

  v_new_balance := v_balance.quantity_on_hand - p_quantity;

  update inventory.stock_balances
  set quantity_on_hand = v_new_balance,
      last_movement_at = statement_timestamp(),
      updated_at = statement_timestamp()
  where id = v_balance.id;

  v_mv_code := 'SM-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));

  insert into inventory.stock_movements (
    tenant_id,
    movement_code,
    movement_type,
    location_id,
    material_id,
    quantity_delta,
    balance_after,
    unit_of_measure,
    project_id,
    site_id,
    task_id,
    notes,
    created_by
  ) values (
    p_tenant_id,
    v_mv_code,
    'project_issue',
    p_location_id,
    p_material_id,
    -p_quantity,
    v_new_balance,
    v_material.unit_of_measure,
    p_project_id,
    coalesce(p_site_id, v_location.site_id),
    p_task_id,
    p_notes,
    v_user.user_id
  )
  returning * into v_movement;

  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    gen_random_uuid(), gen_random_uuid(),
    'inventory.stock_issued', 'stock_movement', v_movement.id::text, 'succeeded',
    jsonb_build_object(
      'movement_code', v_movement.movement_code,
      'location_id', p_location_id,
      'material_id', p_material_id,
      'project_id', p_project_id,
      'quantity', p_quantity,
      'balance_after', v_new_balance
    )
  );

  return jsonb_build_object(
    'id', v_movement.id,
    'tenant_id', v_movement.tenant_id,
    'movement_code', v_movement.movement_code,
    'movement_type', v_movement.movement_type,
    'location_id', v_movement.location_id,
    'material_id', v_movement.material_id,
    'quantity_delta', v_movement.quantity_delta,
    'balance_after', v_movement.balance_after,
    'unit_of_measure', v_movement.unit_of_measure,
    'project_id', v_movement.project_id,
    'site_id', v_movement.site_id,
    'task_id', v_movement.task_id,
    'notes', v_movement.notes,
    'performed_by', v_movement.created_by,
    'created_at', v_movement.created_at
  );
end;
$$;
alter function rpc_private.issue_stock_to_project(uuid, uuid, uuid, uuid, numeric, uuid, uuid, text) owner to m2_inventory_owner;
-- 6.9 rpc_private.transfer_stock
create or replace function rpc_private.transfer_stock(
  p_tenant_id uuid,
  p_from_location_id uuid,
  p_to_location_id uuid,
  p_material_id uuid,
  p_quantity numeric,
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
  v_from_loc inventory.locations%rowtype;
  v_to_loc inventory.locations%rowtype;
  v_material inventory.materials%rowtype;
  v_from_bal inventory.stock_balances%rowtype;
  v_to_bal inventory.stock_balances%rowtype;
  v_from_new_balance numeric(14,4);
  v_to_new_balance numeric(14,4);
  v_batch_id uuid := gen_random_uuid();
  v_mv_code_out text;
  v_mv_code_in text;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    perform set_config('response.status', '401', true);
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    perform set_config('response.status', '403', true);
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not (security.has_permission(p_tenant_id, 'inventory.transfer') or security.has_permission(p_tenant_id, 'inventory.manage_catalogue')) then
    perform set_config('response.status', '403', true);
    raise exception 'forbidden: caller lacks inventory.transfer permission' using errcode = '42501';
  end if;

  if p_from_location_id = p_to_location_id then
    perform set_config('response.status', '400', true);
    raise exception 'origin and destination locations cannot be the same' using errcode = '22023';
  end if;

  if p_quantity <= 0 then
    perform set_config('response.status', '400', true);
    raise exception 'transfer quantity must be strictly greater than zero' using errcode = '22023';
  end if;

  select * into v_from_loc
  from inventory.locations
  where tenant_id = p_tenant_id and id = p_from_location_id and is_active = true;

  if not found then
    perform set_config('response.status', '404', true);
    raise exception 'source location not found in tenant' using errcode = 'P0002';
  end if;

  select * into v_to_loc
  from inventory.locations
  where tenant_id = p_tenant_id and id = p_to_location_id and is_active = true;

  if not found then
    perform set_config('response.status', '404', true);
    raise exception 'destination location not found in tenant' using errcode = 'P0002';
  end if;

  select * into v_material
  from inventory.materials
  where tenant_id = p_tenant_id and id = p_material_id and is_active = true;

  if not found then
    perform set_config('response.status', '404', true);
    raise exception 'material not found in catalogue' using errcode = 'P0002';
  end if;

  -- Lock source balance
  select * into v_from_bal
  from inventory.stock_balances
  where tenant_id = p_tenant_id and location_id = p_from_location_id and material_id = p_material_id
  for update;

  if not found or v_from_bal.quantity_on_hand < p_quantity then
    perform set_config('response.status', '400', true);
    raise exception 'insufficient stock on hand for transfer: requested %, available %', p_quantity, coalesce(v_from_bal.quantity_on_hand, 0) using errcode = 'P0004';
  end if;

  -- Ensure destination balance row exists and lock it
  insert into inventory.stock_balances (
    tenant_id,
    location_id,
    material_id,
    quantity_on_hand,
    reserved_quantity
  ) values (
    p_tenant_id,
    p_to_location_id,
    p_material_id,
    0,
    0
  )
  on conflict (tenant_id, location_id, material_id) do nothing;

  select * into v_to_bal
  from inventory.stock_balances
  where tenant_id = p_tenant_id and location_id = p_to_location_id and material_id = p_material_id
  for update;

  v_from_new_balance := v_from_bal.quantity_on_hand - p_quantity;
  v_to_new_balance := v_to_bal.quantity_on_hand + p_quantity;

  update inventory.stock_balances
  set quantity_on_hand = v_from_new_balance,
      last_movement_at = statement_timestamp(),
      updated_at = statement_timestamp()
  where id = v_from_bal.id;

  update inventory.stock_balances
  set quantity_on_hand = v_to_new_balance,
      last_movement_at = statement_timestamp(),
      updated_at = statement_timestamp()
  where id = v_to_bal.id;

  v_mv_code_out := 'SM-' || upper(substr(md5(random()::text || clock_timestamp()::text || 'out'), 1, 8));
  v_mv_code_in := 'SM-' || upper(substr(md5(random()::text || clock_timestamp()::text || 'in'), 1, 8));

  insert into inventory.stock_movements (
    tenant_id,
    movement_code,
    movement_type,
    location_id,
    material_id,
    quantity_delta,
    balance_after,
    unit_of_measure,
    origin_location_id,
    destination_location_id,
    transfer_batch_id,
    notes,
    created_by
  ) values (
    p_tenant_id,
    v_mv_code_out,
    'transfer_out',
    p_from_location_id,
    p_material_id,
    -p_quantity,
    v_from_new_balance,
    v_material.unit_of_measure,
    p_from_location_id,
    p_to_location_id,
    v_batch_id,
    p_notes,
    v_user.user_id
  );

  insert into inventory.stock_movements (
    tenant_id,
    movement_code,
    movement_type,
    location_id,
    material_id,
    quantity_delta,
    balance_after,
    unit_of_measure,
    origin_location_id,
    destination_location_id,
    transfer_batch_id,
    notes,
    created_by
  ) values (
    p_tenant_id,
    v_mv_code_in,
    'transfer_in',
    p_to_location_id,
    p_material_id,
    p_quantity,
    v_to_new_balance,
    v_material.unit_of_measure,
    p_from_location_id,
    p_to_location_id,
    v_batch_id,
    p_notes,
    v_user.user_id
  );

  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    gen_random_uuid(), gen_random_uuid(),
    'inventory.stock_transferred', 'transfer_batch', v_batch_id::text, 'succeeded',
    jsonb_build_object(
      'transfer_batch_id', v_batch_id,
      'from_location_id', p_from_location_id,
      'to_location_id', p_to_location_id,
      'material_id', p_material_id,
      'quantity', p_quantity,
      'from_balance_after', v_from_new_balance,
      'to_balance_after', v_to_new_balance
    )
  );

  return jsonb_build_object(
    'success', true,
    'transfer_batch_id', v_batch_id,
    'from_location_id', p_from_location_id,
    'to_location_id', p_to_location_id,
    'material_id', p_material_id,
    'quantity', p_quantity,
    'from_balance_after', v_from_new_balance,
    'to_balance_after', v_to_new_balance
  );
end;
$$;
alter function rpc_private.transfer_stock(uuid, uuid, uuid, uuid, numeric, text) owner to m2_inventory_owner;
-- 6.10 rpc_private.adjust_stock
create or replace function rpc_private.adjust_stock(
  p_tenant_id uuid,
  p_location_id uuid,
  p_material_id uuid,
  p_quantity_delta numeric,
  p_adjustment_type text,
  p_reason text,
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
  v_location inventory.locations%rowtype;
  v_material inventory.materials%rowtype;
  v_balance inventory.stock_balances%rowtype;
  v_new_balance numeric(14,4);
  v_mv_code text;
  v_movement inventory.stock_movements%rowtype;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    perform set_config('response.status', '401', true);
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    perform set_config('response.status', '403', true);
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not (security.has_permission(p_tenant_id, 'inventory.adjust') or security.has_permission(p_tenant_id, 'inventory.manage_catalogue')) then
    perform set_config('response.status', '403', true);
    raise exception 'forbidden: caller lacks inventory.adjust permission' using errcode = '42501';
  end if;

  if p_quantity_delta = 0 then
    perform set_config('response.status', '400', true);
    raise exception 'adjustment quantity delta cannot be zero' using errcode = '22023';
  end if;

  if p_adjustment_type not in ('adjustment_in', 'adjustment_out', 'wastage_or_damage') then
    perform set_config('response.status', '400', true);
    raise exception 'invalid adjustment type' using errcode = '22023';
  end if;

  if p_reason is null or char_length(btrim(p_reason)) < 1 then
    perform set_config('response.status', '400', true);
    raise exception 'adjustment reason is required' using errcode = '22023';
  end if;

  select * into v_location
  from inventory.locations
  where tenant_id = p_tenant_id and id = p_location_id and is_active = true;

  if not found then
    perform set_config('response.status', '404', true);
    raise exception 'location not found in tenant' using errcode = 'P0002';
  end if;

  select * into v_material
  from inventory.materials
  where tenant_id = p_tenant_id and id = p_material_id and is_active = true;

  if not found then
    perform set_config('response.status', '404', true);
    raise exception 'material not found in catalogue' using errcode = 'P0002';
  end if;

  -- Ensure balance row exists
  insert into inventory.stock_balances (
    tenant_id,
    location_id,
    material_id,
    quantity_on_hand,
    reserved_quantity
  ) values (
    p_tenant_id,
    p_location_id,
    p_material_id,
    0,
    0
  )
  on conflict (tenant_id, location_id, material_id) do nothing;

  select * into v_balance
  from inventory.stock_balances
  where tenant_id = p_tenant_id and location_id = p_location_id and material_id = p_material_id
  for update;

  v_new_balance := v_balance.quantity_on_hand + p_quantity_delta;
  if v_new_balance < 0 then
    perform set_config('response.status', '400', true);
    raise exception 'adjustment would result in negative stock on hand: current %, delta %', v_balance.quantity_on_hand, p_quantity_delta using errcode = 'P0004';
  end if;

  update inventory.stock_balances
  set quantity_on_hand = v_new_balance,
      last_movement_at = statement_timestamp(),
      updated_at = statement_timestamp()
  where id = v_balance.id;

  v_mv_code := 'SM-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));

  insert into inventory.stock_movements (
    tenant_id,
    movement_code,
    movement_type,
    location_id,
    material_id,
    quantity_delta,
    balance_after,
    unit_of_measure,
    reason,
    notes,
    created_by
  ) values (
    p_tenant_id,
    v_mv_code,
    p_adjustment_type,
    p_location_id,
    p_material_id,
    p_quantity_delta,
    v_new_balance,
    v_material.unit_of_measure,
    p_reason,
    p_notes,
    v_user.user_id
  )
  returning * into v_movement;

  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    gen_random_uuid(), gen_random_uuid(),
    'inventory.stock_adjusted', 'stock_movement', v_movement.id::text, 'succeeded',
    jsonb_build_object(
      'movement_code', v_movement.movement_code,
      'location_id', p_location_id,
      'material_id', p_material_id,
      'quantity_delta', p_quantity_delta,
      'adjustment_type', p_adjustment_type,
      'reason', p_reason,
      'balance_after', v_new_balance
    )
  );

  return jsonb_build_object(
    'id', v_movement.id,
    'tenant_id', v_movement.tenant_id,
    'movement_code', v_movement.movement_code,
    'movement_type', v_movement.movement_type,
    'location_id', v_movement.location_id,
    'material_id', v_movement.material_id,
    'quantity_delta', v_movement.quantity_delta,
    'balance_after', v_movement.balance_after,
    'unit_of_measure', v_movement.unit_of_measure,
    'reason', v_movement.reason,
    'notes', v_movement.notes,
    'performed_by', v_movement.created_by,
    'created_at', v_movement.created_at
  );
end;
$$;
alter function rpc_private.adjust_stock(uuid, uuid, uuid, numeric, text, text, text) owner to m2_inventory_owner;
-- 7. Public Wrapper Functions (public.*)

-- 7.1 public.create_material
create or replace function public.create_material(
  p_tenant_id uuid,
  p_material_code text,
  p_name text,
  p_category text,
  p_unit_of_measure text,
  p_description text default null,
  p_minimum_reorder_level numeric default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return rpc_private.create_material(
    p_tenant_id,
    p_material_code,
    p_name,
    p_category,
    p_unit_of_measure,
    p_description,
    p_minimum_reorder_level
  );
end;
$$;
grant execute on function public.create_material(uuid, text, text, text, text, text, numeric) to authenticated, anon;
-- 7.2 public.list_materials
create or replace function public.list_materials(
  p_tenant_id uuid,
  p_category text default null,
  p_search text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return rpc_private.list_materials(p_tenant_id, p_category, p_search);
end;
$$;
grant execute on function public.list_materials(uuid, text, text) to authenticated, anon;
-- 7.3 public.create_location
create or replace function public.create_location(
  p_tenant_id uuid,
  p_location_code text,
  p_name text,
  p_location_type text,
  p_project_id uuid default null,
  p_site_id uuid default null,
  p_address text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return rpc_private.create_location(
    p_tenant_id,
    p_location_code,
    p_name,
    p_location_type,
    p_project_id,
    p_site_id,
    p_address
  );
end;
$$;
grant execute on function public.create_location(uuid, text, text, text, uuid, uuid, text) to authenticated, anon;
-- 7.4 public.list_locations
create or replace function public.list_locations(
  p_tenant_id uuid,
  p_project_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return rpc_private.list_locations(p_tenant_id, p_project_id);
end;
$$;
grant execute on function public.list_locations(uuid, uuid) to authenticated, anon;
-- 7.5 public.list_stock_balances
create or replace function public.list_stock_balances(
  p_tenant_id uuid,
  p_location_id uuid default null,
  p_material_id uuid default null,
  p_low_stock_only boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return rpc_private.list_stock_balances(p_tenant_id, p_location_id, p_material_id, p_low_stock_only);
end;
$$;
grant execute on function public.list_stock_balances(uuid, uuid, uuid, boolean) to authenticated, anon;
-- 7.6 public.list_stock_movements
create or replace function public.list_stock_movements(
  p_tenant_id uuid,
  p_location_id uuid default null,
  p_material_id uuid default null,
  p_movement_type text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return rpc_private.list_stock_movements(p_tenant_id, p_location_id, p_material_id, p_movement_type);
end;
$$;
grant execute on function public.list_stock_movements(uuid, uuid, uuid, text) to authenticated, anon;
-- 7.7 public.receive_stock_from_goods_receipt
create or replace function public.receive_stock_from_goods_receipt(
  p_tenant_id uuid,
  p_location_id uuid,
  p_receipt_id uuid,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return rpc_private.receive_stock_from_goods_receipt(
    p_tenant_id,
    p_location_id,
    p_receipt_id,
    p_items
  );
end;
$$;
grant execute on function public.receive_stock_from_goods_receipt(uuid, uuid, uuid, jsonb) to authenticated, anon;
-- 7.8 public.issue_stock_to_project
create or replace function public.issue_stock_to_project(
  p_tenant_id uuid,
  p_location_id uuid,
  p_material_id uuid,
  p_project_id uuid,
  p_quantity numeric,
  p_task_id uuid default null,
  p_site_id uuid default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return rpc_private.issue_stock_to_project(
    p_tenant_id,
    p_location_id,
    p_material_id,
    p_project_id,
    p_quantity,
    p_task_id,
    p_site_id,
    p_notes
  );
end;
$$;
grant execute on function public.issue_stock_to_project(uuid, uuid, uuid, uuid, numeric, uuid, uuid, text) to authenticated, anon;
-- 7.9 public.transfer_stock
create or replace function public.transfer_stock(
  p_tenant_id uuid,
  p_from_location_id uuid,
  p_to_location_id uuid,
  p_material_id uuid,
  p_quantity numeric,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return rpc_private.transfer_stock(
    p_tenant_id,
    p_from_location_id,
    p_to_location_id,
    p_material_id,
    p_quantity,
    p_notes
  );
end;
$$;
grant execute on function public.transfer_stock(uuid, uuid, uuid, uuid, numeric, text) to authenticated, anon;
-- 7.10 public.adjust_stock
create or replace function public.adjust_stock(
  p_tenant_id uuid,
  p_location_id uuid,
  p_material_id uuid,
  p_quantity_delta numeric,
  p_adjustment_type text,
  p_reason text,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return rpc_private.adjust_stock(
    p_tenant_id,
    p_location_id,
    p_material_id,
    p_quantity_delta,
    p_adjustment_type,
    p_reason,
    p_notes
  );
end;
$$;
grant execute on function public.adjust_stock(uuid, uuid, uuid, numeric, text, text, text) to authenticated, anon;
