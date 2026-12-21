-- Exported unchanged from the live migration history: 202610150021 m2_procurement_workflow.
-- M2 Procurement Foundation: Material Requests, Supervisor Review, Approval, Purchase Orders, and Goods Receipts
-- Migration 0021: Schema, Tables, IAM Permissions, RLS Policies, and Private/Public RPCs

-- 1. Create Procurement Owner Role
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'm2_procurement_owner') then
    create role m2_procurement_owner nologin nobypassrls nocreatedb nocreaterole noinherit;
  end if;
end $$;
grant m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner, m1_config_owner, m2_projects_owner, m2_procurement_owner to postgres;
-- 2. Create Schema
create schema if not exists procurement authorization m2_procurement_owner;
revoke all on schema procurement from public, anon, authenticated;
grant usage on schema procurement to postgres, m2_procurement_owner;
grant usage, create on schema rpc_private to m2_procurement_owner;
grant usage on schema security, platform, iam, operations, projects, extensions to m2_procurement_owner;
grant execute on function security.current_user_id() to m2_procurement_owner;
grant execute on function security.active_membership_id(uuid) to m2_procurement_owner;
grant execute on function security.has_permission(uuid, text) to m2_procurement_owner;
grant execute on function security.gateway_uid() to m2_procurement_owner;
grant execute on function security.gateway_jwt() to m2_procurement_owner;
grant execute on function security.gateway_verified_identity() to m2_procurement_owner;
grant select on platform.tenants to m2_procurement_owner;
grant select, insert, update on iam.identity_refs to m2_procurement_owner;
grant select on iam.memberships, iam.membership_roles, iam.roles, iam.permissions, iam.role_permissions to m2_procurement_owner;
grant select on projects.projects, projects.sites, projects.project_members to m2_procurement_owner;
grant select, insert on operations.audit_events, operations.outbox_events to m2_procurement_owner;
-- Cross-schema FORCE RLS policies for m2_procurement_owner
create policy procurement_owner_memberships_read on iam.memberships
  for select to m2_procurement_owner using (true);
create policy procurement_owner_identity_refs on iam.identity_refs
  to m2_procurement_owner using (true) with check (true);
create policy procurement_owner_tenants_read on platform.tenants
  for select to m2_procurement_owner using (true);
create policy procurement_owner_projects_read on projects.projects
  for select to m2_procurement_owner using (true);
create policy procurement_owner_sites_read on projects.sites
  for select to m2_procurement_owner using (true);
create policy procurement_owner_audit_insert on operations.audit_events
  to m2_procurement_owner using (true) with check (true);
create policy procurement_owner_outbox_insert on operations.outbox_events
  to m2_procurement_owner using (true) with check (true);
-- 3. Register IAM Permissions for Procurement
insert into iam.permissions (key, domain, description, risk_level, assignable_to_tenant_roles)
values
  ('procurement.read', 'procurement', 'Read suppliers, material requests, purchase orders, and goods receipts', 'low', true),
  ('procurement.request', 'procurement', 'Create and submit site material requisitions', 'medium', true),
  ('procurement.review', 'procurement', 'Review site material requisitions as site supervisor', 'medium', true),
  ('procurement.approve', 'procurement', 'Approve material requests for purchasing', 'high', true),
  ('procurement.po', 'procurement', 'Generate and issue purchase orders to suppliers', 'high', true),
  ('procurement.receive', 'procurement', 'Confirm and record receipt of goods on site', 'medium', true)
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
  and p.key in (
    'procurement.read', 'procurement.request', 'procurement.review',
    'procurement.approve', 'procurement.po', 'procurement.receive'
  )
on conflict (tenant_id, role_id, permission_key) do nothing;
-- 4. Tables

-- 4.1 procurement.suppliers
create table if not exists procurement.suppliers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  supplier_code text not null check (supplier_code ~ '^[A-Z0-9_-]{2,30}$'),
  name text not null check (char_length(btrim(name)) between 1 and 150),
  contact_name text check (contact_name is null or char_length(contact_name) <= 120),
  phone text check (phone is null or char_length(phone) <= 40),
  email text check (email is null or char_length(email) <= 320),
  address text check (address is null or char_length(address) <= 500),
  status text not null default 'active' check (status in ('active', 'inactive', 'blocked')),
  credit_terms text not null default 'cash' check (credit_terms in ('cash', 'net_15', 'net_30', 'net_60', 'advance')),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  unique (tenant_id, id),
  unique (tenant_id, supplier_code)
);
alter table procurement.suppliers owner to m2_procurement_owner;
grant select on procurement.suppliers to postgres, m1_iam_owner;
alter table procurement.suppliers enable row level security;
alter table procurement.suppliers force row level security;
create policy procurement_owner_suppliers on procurement.suppliers to m2_procurement_owner using (true) with check (true);
-- 4.2 procurement.material_requests
create table if not exists procurement.material_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  project_id uuid not null,
  site_id uuid,
  request_code text not null check (request_code ~ '^[A-Z0-9_-]{2,30}$'),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  urgency text not null default 'medium' check (urgency in ('low', 'medium', 'high', 'emergency')),
  status text not null default 'submitted' check (status in ('draft', 'submitted', 'supervisor_reviewed', 'approved', 'rejected', 'ordered', 'fulfilled')),
  estimated_total numeric(14,2) not null default 0 check (estimated_total >= 0),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  requested_by uuid not null,
  supervisor_reviewed_by uuid,
  supervisor_reviewed_at timestamptz,
  supervisor_notes text check (supervisor_notes is null or char_length(supervisor_notes) <= 2000),
  approved_by uuid,
  approved_at timestamptz,
  rejection_reason text check (rejection_reason is null or char_length(rejection_reason) <= 2000),
  notes text check (notes is null or char_length(notes) <= 2000),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  version bigint not null default 1 check (version > 0),
  unique (tenant_id, id),
  unique (tenant_id, request_code),
  foreign key (tenant_id, project_id) references projects.projects(tenant_id, id) on update restrict on delete restrict,
  foreign key (tenant_id, site_id) references projects.sites(tenant_id, id) on update restrict on delete set null,
  foreign key (tenant_id, requested_by) references iam.memberships(tenant_id, id) on update restrict on delete restrict,
  foreign key (tenant_id, supervisor_reviewed_by) references iam.memberships(tenant_id, id) on update restrict on delete set null,
  foreign key (tenant_id, approved_by) references iam.memberships(tenant_id, id) on update restrict on delete set null
);
alter table procurement.material_requests owner to m2_procurement_owner;
grant select on procurement.material_requests to postgres, m1_iam_owner;
alter table procurement.material_requests enable row level security;
alter table procurement.material_requests force row level security;
create policy procurement_owner_material_requests on procurement.material_requests to m2_procurement_owner using (true) with check (true);
-- 4.3 procurement.material_request_items
create table if not exists procurement.material_request_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  request_id uuid not null,
  item_description text not null check (char_length(btrim(item_description)) between 1 and 250),
  quantity numeric(12,3) not null check (quantity > 0),
  unit text not null check (char_length(btrim(unit)) between 1 and 30),
  estimated_unit_price numeric(14,2) not null default 0 check (estimated_unit_price >= 0),
  line_total numeric(14,2) not null default 0 check (line_total >= 0),
  notes text check (notes is null or char_length(notes) <= 500),
  unique (tenant_id, id),
  foreign key (tenant_id, request_id) references procurement.material_requests(tenant_id, id) on update restrict on delete cascade
);
alter table procurement.material_request_items owner to m2_procurement_owner;
grant select on procurement.material_request_items to postgres, m1_iam_owner;
alter table procurement.material_request_items enable row level security;
alter table procurement.material_request_items force row level security;
create policy procurement_owner_request_items on procurement.material_request_items to m2_procurement_owner using (true) with check (true);
-- 4.4 procurement.purchase_orders
create table if not exists procurement.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  po_code text not null check (po_code ~ '^[A-Z0-9_-]{2,30}$'),
  project_id uuid not null,
  site_id uuid,
  supplier_id uuid not null,
  request_id uuid,
  status text not null default 'issued' check (status in ('draft', 'issued', 'partially_delivered', 'delivered', 'cancelled')),
  total_amount numeric(14,2) not null check (total_amount >= 0),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  issued_by uuid not null,
  issued_at timestamptz not null default statement_timestamp(),
  expected_delivery_date date,
  delivery_address text check (delivery_address is null or char_length(delivery_address) <= 500),
  notes text check (notes is null or char_length(notes) <= 2000),
  version bigint not null default 1 check (version > 0),
  unique (tenant_id, id),
  unique (tenant_id, po_code),
  foreign key (tenant_id, project_id) references projects.projects(tenant_id, id) on update restrict on delete restrict,
  foreign key (tenant_id, site_id) references projects.sites(tenant_id, id) on update restrict on delete set null,
  foreign key (tenant_id, supplier_id) references procurement.suppliers(tenant_id, id) on update restrict on delete restrict,
  foreign key (tenant_id, request_id) references procurement.material_requests(tenant_id, id) on update restrict on delete set null,
  foreign key (tenant_id, issued_by) references iam.memberships(tenant_id, id) on update restrict on delete restrict
);
alter table procurement.purchase_orders owner to m2_procurement_owner;
grant select on procurement.purchase_orders to postgres, m1_iam_owner;
alter table procurement.purchase_orders enable row level security;
alter table procurement.purchase_orders force row level security;
create policy procurement_owner_purchase_orders on procurement.purchase_orders to m2_procurement_owner using (true) with check (true);
-- 4.5 procurement.purchase_order_items
create table if not exists procurement.purchase_order_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  po_id uuid not null,
  item_description text not null check (char_length(btrim(item_description)) between 1 and 250),
  quantity numeric(12,3) not null check (quantity > 0),
  unit text not null check (char_length(btrim(unit)) between 1 and 30),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  line_total numeric(14,2) not null check (line_total >= 0),
  received_quantity numeric(12,3) not null default 0 check (received_quantity >= 0),
  unique (tenant_id, id),
  foreign key (tenant_id, po_id) references procurement.purchase_orders(tenant_id, id) on update restrict on delete cascade
);
alter table procurement.purchase_order_items owner to m2_procurement_owner;
grant select on procurement.purchase_order_items to postgres, m1_iam_owner;
alter table procurement.purchase_order_items enable row level security;
alter table procurement.purchase_order_items force row level security;
create policy procurement_owner_po_items on procurement.purchase_order_items to m2_procurement_owner using (true) with check (true);
-- 4.6 procurement.goods_receipts
create table if not exists procurement.goods_receipts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  receipt_code text not null check (receipt_code ~ '^[A-Z0-9_-]{2,30}$'),
  po_id uuid not null,
  project_id uuid not null,
  site_id uuid,
  received_by uuid not null,
  received_at timestamptz not null default statement_timestamp(),
  delivery_note_ref text check (delivery_note_ref is null or char_length(delivery_note_ref) <= 100),
  status text not null default 'confirmed' check (status in ('draft', 'confirmed', 'rejected')),
  condition_notes text check (condition_notes is null or char_length(condition_notes) <= 2000),
  discrepancy_reported boolean not null default false,
  created_at timestamptz not null default statement_timestamp(),
  unique (tenant_id, id),
  unique (tenant_id, receipt_code),
  foreign key (tenant_id, po_id) references procurement.purchase_orders(tenant_id, id) on update restrict on delete restrict,
  foreign key (tenant_id, project_id) references projects.projects(tenant_id, id) on update restrict on delete restrict,
  foreign key (tenant_id, site_id) references projects.sites(tenant_id, id) on update restrict on delete set null,
  foreign key (tenant_id, received_by) references iam.memberships(tenant_id, id) on update restrict on delete restrict
);
alter table procurement.goods_receipts owner to m2_procurement_owner;
grant select on procurement.goods_receipts to postgres, m1_iam_owner;
alter table procurement.goods_receipts enable row level security;
alter table procurement.goods_receipts force row level security;
create policy procurement_owner_goods_receipts on procurement.goods_receipts to m2_procurement_owner using (true) with check (true);
-- 4.7 procurement.goods_receipt_items
create table if not exists procurement.goods_receipt_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  receipt_id uuid not null,
  po_item_id uuid not null,
  quantity_received numeric(12,3) not null check (quantity_received > 0),
  unit text not null check (char_length(btrim(unit)) between 1 and 30),
  remarks text check (remarks is null or char_length(remarks) <= 500),
  unique (tenant_id, id),
  foreign key (tenant_id, receipt_id) references procurement.goods_receipts(tenant_id, id) on update restrict on delete cascade,
  foreign key (tenant_id, po_item_id) references procurement.purchase_order_items(tenant_id, id) on update restrict on delete restrict
);
alter table procurement.goods_receipt_items owner to m2_procurement_owner;
grant select on procurement.goods_receipt_items to postgres, m1_iam_owner;
alter table procurement.goods_receipt_items enable row level security;
alter table procurement.goods_receipt_items force row level security;
create policy procurement_owner_receipt_items on procurement.goods_receipt_items to m2_procurement_owner using (true) with check (true);
-- 5. RPC Functions

--------------------------------------------------------------------------------
-- 5.1 create_supplier
--------------------------------------------------------------------------------
create or replace function rpc_private.create_supplier(
  p_tenant_id uuid,
  p_supplier_code text,
  p_name text,
  p_contact_name text default null,
  p_phone text default null,
  p_email text default null,
  p_address text default null,
  p_credit_terms text default 'cash',
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_supplier record;
  v_code text;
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

  if not security.has_permission(p_tenant_id, 'procurement.po') then
    raise exception 'forbidden: caller lacks procurement.po permission' using errcode = '42501';
  end if;

  if p_name is null or char_length(btrim(p_name)) < 1 then
    raise exception 'supplier name is required' using errcode = '22023';
  end if;

  v_code := upper(btrim(p_supplier_code));
  if v_code is null or v_code !~ '^[A-Z0-9_-]{2,30}$' then
    raise exception 'invalid supplier code' using errcode = '22023';
  end if;

  if exists (select 1 from procurement.suppliers where tenant_id = p_tenant_id and supplier_code = v_code) then
    perform set_config('response.status', '409', true);
    raise exception 'supplier code % already exists', v_code using errcode = '23505';
  end if;

  insert into procurement.suppliers (
    tenant_id, supplier_code, name, contact_name, phone, email, address, credit_terms
  ) values (
    p_tenant_id, v_code, btrim(p_name), p_contact_name, p_phone, p_email, p_address, coalesce(p_credit_terms, 'cash')
  ) returning * into v_supplier;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'supplier.created', 'supplier', v_supplier.id::text, 'succeeded',
    jsonb_build_object('supplier_code', v_supplier.supplier_code, 'name', v_supplier.name)
  );

  return jsonb_build_object(
    'id', v_supplier.id,
    'tenant_id', v_supplier.tenant_id,
    'supplier_code', v_supplier.supplier_code,
    'name', v_supplier.name,
    'contact_name', v_supplier.contact_name,
    'phone', v_supplier.phone,
    'email', v_supplier.email,
    'address', v_supplier.address,
    'credit_terms', v_supplier.credit_terms,
    'status', v_supplier.status,
    'created_at', v_supplier.created_at
  );
end;
$$;
alter function rpc_private.create_supplier(uuid, text, text, text, text, text, text, text, uuid, uuid) owner to m2_procurement_owner;
create or replace function public.create_supplier(
  p_tenant_id uuid,
  p_supplier_code text,
  p_name text,
  p_contact_name text default null,
  p_phone text default null,
  p_email text default null,
  p_address text default null,
  p_credit_terms text default 'cash',
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.create_supplier(
    p_tenant_id, p_supplier_code, p_name, p_contact_name, p_phone, p_email, p_address, p_credit_terms, p_request_id, p_correlation_id
  );
end;
$$;
--------------------------------------------------------------------------------
-- 5.2 list_suppliers
--------------------------------------------------------------------------------
create or replace function rpc_private.list_suppliers(
  p_tenant_id uuid,
  p_status text default null
) returns jsonb
language plpgsql security definer stable set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_suppliers jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'procurement.read') then
    raise exception 'forbidden: caller lacks procurement.read permission' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', s.id,
      'tenant_id', s.tenant_id,
      'supplier_code', s.supplier_code,
      'name', s.name,
      'contact_name', s.contact_name,
      'phone', s.phone,
      'email', s.email,
      'address', s.address,
      'credit_terms', s.credit_terms,
      'status', s.status,
      'created_at', s.created_at
    ) order by s.name asc
  ), '[]'::jsonb)
  into v_suppliers
  from procurement.suppliers s
  where s.tenant_id = p_tenant_id
    and (p_status is null or s.status = p_status);

  return v_suppliers;
end;
$$;
alter function rpc_private.list_suppliers(uuid, text) owner to m2_procurement_owner;
create or replace function public.list_suppliers(
  p_tenant_id uuid,
  p_status text default null
) returns jsonb
language plpgsql security invoker stable set search_path = ''
as $$
begin
  return rpc_private.list_suppliers(p_tenant_id, p_status);
end;
$$;
--------------------------------------------------------------------------------
-- 5.3 create_material_request (with items)
--------------------------------------------------------------------------------
create or replace function rpc_private.create_material_request(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid,
  p_request_code text,
  p_title text,
  p_urgency text,
  p_notes text,
  p_items jsonb,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_req record;
  v_code text;
  v_item record;
  v_total numeric(14,2) := 0;
  v_audit_id uuid;
  v_items_result jsonb := '[]'::jsonb;
  v_item_id uuid;
  v_line_total numeric(14,2);
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'procurement.request') then
    raise exception 'forbidden: caller lacks procurement.request permission' using errcode = '42501';
  end if;

  -- Validate project belongs to tenant
  if not exists (select 1 from projects.projects where tenant_id = p_tenant_id and id = p_project_id) then
    perform set_config('response.status', '404', true);
    raise exception 'project not found in tenant' using errcode = 'P0002';
  end if;

  -- Validate site if provided
  if p_site_id is not null and not exists (
    select 1 from projects.sites where tenant_id = p_tenant_id and id = p_site_id and project_id = p_project_id
  ) then
    perform set_config('response.status', '404', true);
    raise exception 'site not found in project' using errcode = 'P0002';
  end if;

  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'at least one request item is required' using errcode = '22023';
  end if;

  v_code := upper(btrim(p_request_code));
  if v_code is null or v_code !~ '^[A-Z0-9_-]{2,30}$' then
    raise exception 'invalid request code' using errcode = '22023';
  end if;

  if exists (select 1 from procurement.material_requests where tenant_id = p_tenant_id and request_code = v_code) then
    perform set_config('response.status', '409', true);
    raise exception 'request code % already exists', v_code using errcode = '23505';
  end if;

  -- Calculate estimated total from items
  for v_item in select * from jsonb_to_recordset(p_items) as x(
    item_description text, quantity numeric, unit text, estimated_unit_price numeric, notes text
  ) loop
    v_line_total := round(v_item.quantity * coalesce(v_item.estimated_unit_price, 0), 2);
    v_total := v_total + v_line_total;
  end loop;

  insert into procurement.material_requests (
    tenant_id, project_id, site_id, request_code, title, urgency,
    status, estimated_total, currency, requested_by, notes
  ) values (
    p_tenant_id, p_project_id, p_site_id, v_code, btrim(p_title),
    coalesce(p_urgency, 'medium'), 'submitted', v_total, 'USD', v_membership_id, p_notes
  ) returning * into v_req;

  -- Insert items
  for v_item in select * from jsonb_to_recordset(p_items) as x(
    item_description text, quantity numeric, unit text, estimated_unit_price numeric, notes text
  ) loop
    v_item_id := gen_random_uuid();
    v_line_total := round(v_item.quantity * coalesce(v_item.estimated_unit_price, 0), 2);

    insert into procurement.material_request_items (
      id, tenant_id, request_id, item_description, quantity, unit, estimated_unit_price, line_total, notes
    ) values (
      v_item_id, p_tenant_id, v_req.id, btrim(v_item.item_description), v_item.quantity, btrim(v_item.unit),
      coalesce(v_item.estimated_unit_price, 0), v_line_total, v_item.notes
    );
  end loop;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'material_request.created', 'material_request', v_req.id::text, 'succeeded',
    jsonb_build_object('request_code', v_req.request_code, 'estimated_total', v_total, 'project_id', p_project_id)
  );

  return rpc_private.get_material_request(p_tenant_id, v_req.id);
end;
$$;
alter function rpc_private.create_material_request(uuid, uuid, uuid, text, text, text, text, jsonb, uuid, uuid) owner to m2_procurement_owner;
create or replace function public.create_material_request(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid,
  p_request_code text,
  p_title text,
  p_urgency text,
  p_notes text,
  p_items jsonb,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.create_material_request(
    p_tenant_id, p_project_id, p_site_id, p_request_code, p_title, p_urgency, p_notes, p_items, p_request_id, p_correlation_id
  );
end;
$$;
--------------------------------------------------------------------------------
-- 5.4 get_material_request
--------------------------------------------------------------------------------
create or replace function rpc_private.get_material_request(
  p_tenant_id uuid,
  p_request_id uuid
) returns jsonb
language plpgsql security definer stable set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_req record;
  v_items jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'procurement.read') then
    raise exception 'forbidden: caller lacks procurement.read permission' using errcode = '42501';
  end if;

  select r.*,
         p.name as project_name, p.project_code,
         s.name as site_name, s.site_code,
         req_i.email as requested_by_email,
         rev_i.email as supervisor_reviewed_by_email,
         app_i.email as approved_by_email
  into v_req
  from procurement.material_requests r
  join projects.projects p on (p.tenant_id, p.id) = (r.tenant_id, r.project_id)
  left join projects.sites s on (s.tenant_id, s.id) = (r.tenant_id, r.site_id)
  join iam.memberships req_m on (req_m.tenant_id, req_m.id) = (r.tenant_id, r.requested_by)
  left join iam.identity_refs req_i on req_i.user_id = req_m.user_id
  left join iam.memberships rev_m on (rev_m.tenant_id, rev_m.id) = (r.tenant_id, r.supervisor_reviewed_by)
  left join iam.identity_refs rev_i on rev_i.user_id = rev_m.user_id
  left join iam.memberships app_m on (app_m.tenant_id, app_m.id) = (r.tenant_id, r.approved_by)
  left join iam.identity_refs app_i on app_i.user_id = app_m.user_id
  where r.tenant_id = p_tenant_id and r.id = p_request_id;

  if v_req.id is null then
    perform set_config('response.status', '404', true);
    raise exception 'material request not found' using errcode = 'P0002';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', i.id,
      'request_id', i.request_id,
      'item_description', i.item_description,
      'quantity', i.quantity,
      'unit', i.unit,
      'estimated_unit_price', i.estimated_unit_price,
      'line_total', i.line_total,
      'notes', i.notes
    ) order by i.id asc
  ), '[]'::jsonb)
  into v_items
  from procurement.material_request_items i
  where i.tenant_id = p_tenant_id and i.request_id = p_request_id;

  return jsonb_build_object(
    'id', v_req.id,
    'tenant_id', v_req.tenant_id,
    'project_id', v_req.project_id,
    'project_name', v_req.project_name,
    'project_code', v_req.project_code,
    'site_id', v_req.site_id,
    'site_name', v_req.site_name,
    'site_code', v_req.site_code,
    'request_code', v_req.request_code,
    'title', v_req.title,
    'urgency', v_req.urgency,
    'status', v_req.status,
    'estimated_total', v_req.estimated_total,
    'currency', v_req.currency,
    'requested_by', v_req.requested_by,
    'requested_by_email', v_req.requested_by_email,
    'supervisor_reviewed_by', v_req.supervisor_reviewed_by,
    'supervisor_reviewed_by_email', v_req.supervisor_reviewed_by_email,
    'supervisor_reviewed_at', v_req.supervisor_reviewed_at,
    'supervisor_notes', v_req.supervisor_notes,
    'approved_by', v_req.approved_by,
    'approved_by_email', v_req.approved_by_email,
    'approved_at', v_req.approved_at,
    'rejection_reason', v_req.rejection_reason,
    'notes', v_req.notes,
    'created_at', v_req.created_at,
    'updated_at', v_req.updated_at,
    'items', v_items
  );
end;
$$;
alter function rpc_private.get_material_request(uuid, uuid) owner to m2_procurement_owner;
create or replace function public.get_material_request(
  p_tenant_id uuid,
  p_request_id uuid
) returns jsonb
language plpgsql security invoker stable set search_path = ''
as $$
begin
  return rpc_private.get_material_request(p_tenant_id, p_request_id);
end;
$$;
--------------------------------------------------------------------------------
-- 5.5 list_material_requests
--------------------------------------------------------------------------------
create or replace function rpc_private.list_material_requests(
  p_tenant_id uuid,
  p_project_id uuid default null,
  p_site_id uuid default null,
  p_status text default null
) returns jsonb
language plpgsql security definer stable set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_requests jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'procurement.read') then
    raise exception 'forbidden: caller lacks procurement.read permission' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', r.id,
      'tenant_id', r.tenant_id,
      'project_id', r.project_id,
      'project_name', p.name,
      'project_code', p.project_code,
      'site_id', r.site_id,
      'site_name', s.name,
      'request_code', r.request_code,
      'title', r.title,
      'urgency', r.urgency,
      'status', r.status,
      'estimated_total', r.estimated_total,
      'currency', r.currency,
      'requested_by', r.requested_by,
      'requested_by_email', req_i.email,
      'items_count', (select count(*) from procurement.material_request_items i where i.tenant_id = r.tenant_id and i.request_id = r.id),
      'created_at', r.created_at
    ) order by
        case r.urgency when 'emergency' then 1 when 'high' then 2 when 'medium' then 3 else 4 end,
        r.created_at desc
  ), '[]'::jsonb)
  into v_requests
  from procurement.material_requests r
  join projects.projects p on (p.tenant_id, p.id) = (r.tenant_id, r.project_id)
  left join projects.sites s on (s.tenant_id, s.id) = (r.tenant_id, r.site_id)
  join iam.memberships req_m on (req_m.tenant_id, req_m.id) = (r.tenant_id, r.requested_by)
  left join iam.identity_refs req_i on req_i.user_id = req_m.user_id
  where r.tenant_id = p_tenant_id
    and (p_project_id is null or r.project_id = p_project_id)
    and (p_site_id is null or r.site_id = p_site_id)
    and (p_status is null or r.status = p_status);

  return v_requests;
end;
$$;
alter function rpc_private.list_material_requests(uuid, uuid, uuid, text) owner to m2_procurement_owner;
create or replace function public.list_material_requests(
  p_tenant_id uuid,
  p_project_id uuid default null,
  p_site_id uuid default null,
  p_status text default null
) returns jsonb
language plpgsql security invoker stable set search_path = ''
as $$
begin
  return rpc_private.list_material_requests(p_tenant_id, p_project_id, p_site_id, p_status);
end;
$$;
--------------------------------------------------------------------------------
-- 5.6 review_material_request (Supervisor Review)
--------------------------------------------------------------------------------
create or replace function rpc_private.review_material_request(
  p_tenant_id uuid,
  p_request_id uuid,
  p_decision text, -- 'reviewed' | 'rejected'
  p_supervisor_notes text default null,
  p_request_id_audit uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_req record;
  v_new_status text;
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

  if not security.has_permission(p_tenant_id, 'procurement.review') then
    raise exception 'forbidden: caller lacks procurement.review permission' using errcode = '42501';
  end if;

  select * into v_req from procurement.material_requests
  where tenant_id = p_tenant_id and id = p_request_id;

  if v_req.id is null then
    perform set_config('response.status', '404', true);
    raise exception 'material request not found' using errcode = 'P0002';
  end if;

  if v_req.status != 'submitted' then
    perform set_config('response.status', '400', true);
    raise exception 'only submitted requests can be reviewed by supervisor' using errcode = '22023';
  end if;

  if p_decision = 'reviewed' then
    v_new_status := 'supervisor_reviewed';
  elsif p_decision = 'rejected' then
    v_new_status := 'rejected';
  else
    raise exception 'invalid review decision: must be reviewed or rejected' using errcode = '22023';
  end if;

  update procurement.material_requests
  set status = v_new_status,
      supervisor_reviewed_by = v_membership_id,
      supervisor_reviewed_at = clock_timestamp(),
      supervisor_notes = p_supervisor_notes,
      rejection_reason = case when p_decision = 'rejected' then p_supervisor_notes else null end,
      updated_at = clock_timestamp(),
      version = version + 1
  where tenant_id = p_tenant_id and id = p_request_id
  returning * into v_req;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id_audit, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'material_request.supervisor_reviewed', 'material_request', v_req.id::text, 'succeeded',
    jsonb_build_object('decision', p_decision, 'request_code', v_req.request_code, 'notes', p_supervisor_notes)
  );

  return rpc_private.get_material_request(p_tenant_id, p_request_id);
end;
$$;
alter function rpc_private.review_material_request(uuid, uuid, text, text, uuid, uuid) owner to m2_procurement_owner;
create or replace function public.review_material_request(
  p_tenant_id uuid,
  p_request_id uuid,
  p_decision text,
  p_supervisor_notes text default null,
  p_request_id_audit uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.review_material_request(
    p_tenant_id, p_request_id, p_decision, p_supervisor_notes, p_request_id_audit, p_correlation_id
  );
end;
$$;
--------------------------------------------------------------------------------
-- 5.7 approve_material_request (Management / Project Manager Approval)
--------------------------------------------------------------------------------
create or replace function rpc_private.approve_material_request(
  p_tenant_id uuid,
  p_request_id uuid,
  p_decision text, -- 'approved' | 'rejected'
  p_reason text default null,
  p_request_id_audit uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_req record;
  v_new_status text;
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

  if not security.has_permission(p_tenant_id, 'procurement.approve') then
    raise exception 'forbidden: caller lacks procurement.approve permission' using errcode = '42501';
  end if;

  select * into v_req from procurement.material_requests
  where tenant_id = p_tenant_id and id = p_request_id;

  if v_req.id is null then
    perform set_config('response.status', '404', true);
    raise exception 'material request not found' using errcode = 'P0002';
  end if;

  -- Can approve from submitted or supervisor_reviewed state
  if v_req.status not in ('submitted', 'supervisor_reviewed') then
    perform set_config('response.status', '400', true);
    raise exception 'request is not in a pending review/approval state' using errcode = '22023';
  end if;

  if p_decision = 'approved' then
    v_new_status := 'approved';
  elsif p_decision = 'rejected' then
    v_new_status := 'rejected';
  else
    raise exception 'invalid approval decision: must be approved or rejected' using errcode = '22023';
  end if;

  update procurement.material_requests
  set status = v_new_status,
      approved_by = case when p_decision = 'approved' then v_membership_id else approved_by end,
      approved_at = case when p_decision = 'approved' then clock_timestamp() else approved_at end,
      rejection_reason = case when p_decision = 'rejected' then p_reason else null end,
      updated_at = clock_timestamp(),
      version = version + 1
  where tenant_id = p_tenant_id and id = p_request_id
  returning * into v_req;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id_audit, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'material_request.approved', 'material_request', v_req.id::text, 'succeeded',
    jsonb_build_object('decision', p_decision, 'request_code', v_req.request_code, 'reason', p_reason)
  );

  return rpc_private.get_material_request(p_tenant_id, p_request_id);
end;
$$;
alter function rpc_private.approve_material_request(uuid, uuid, text, text, uuid, uuid) owner to m2_procurement_owner;
create or replace function public.approve_material_request(
  p_tenant_id uuid,
  p_request_id uuid,
  p_decision text,
  p_reason text default null,
  p_request_id_audit uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.approve_material_request(
    p_tenant_id, p_request_id, p_decision, p_reason, p_request_id_audit, p_correlation_id
  );
end;
$$;
--------------------------------------------------------------------------------
-- 5.8 create_purchase_order (Issue Purchase Order)
--------------------------------------------------------------------------------
create or replace function rpc_private.create_purchase_order(
  p_tenant_id uuid,
  p_po_code text,
  p_project_id uuid,
  p_site_id uuid,
  p_supplier_id uuid,
  p_request_id uuid default null,
  p_expected_delivery_date date default null,
  p_delivery_address text default null,
  p_notes text default null,
  p_items jsonb default null,
  p_request_id_audit uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_po record;
  v_code text;
  v_item record;
  v_total numeric(14,2) := 0;
  v_audit_id uuid;
  v_po_item_id uuid;
  v_line_total numeric(14,2);
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'procurement.po') then
    raise exception 'forbidden: caller lacks procurement.po permission' using errcode = '42501';
  end if;

  -- Validate project
  if not exists (select 1 from projects.projects where tenant_id = p_tenant_id and id = p_project_id) then
    perform set_config('response.status', '404', true);
    raise exception 'project not found in tenant' using errcode = 'P0002';
  end if;

  -- Validate supplier
  if not exists (select 1 from procurement.suppliers where tenant_id = p_tenant_id and id = p_supplier_id and status = 'active') then
    perform set_config('response.status', '404', true);
    raise exception 'active supplier not found in tenant' using errcode = 'P0002';
  end if;

  -- Validate request if provided
  if p_request_id is not null and not exists (
    select 1 from procurement.material_requests where tenant_id = p_tenant_id and id = p_request_id and status = 'approved'
  ) then
    perform set_config('response.status', '400', true);
    raise exception 'material request must be in approved status to generate purchase order' using errcode = '22023';
  end if;

  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'at least one purchase order item is required' using errcode = '22023';
  end if;

  v_code := upper(btrim(p_po_code));
  if v_code is null or v_code !~ '^[A-Z0-9_-]{2,30}$' then
    raise exception 'invalid purchase order code' using errcode = '22023';
  end if;

  if exists (select 1 from procurement.purchase_orders where tenant_id = p_tenant_id and po_code = v_code) then
    perform set_config('response.status', '409', true);
    raise exception 'purchase order code % already exists', v_code using errcode = '23505';
  end if;

  -- Compute total amount
  for v_item in select * from jsonb_to_recordset(p_items) as x(
    item_description text, quantity numeric, unit text, unit_price numeric
  ) loop
    v_line_total := round(v_item.quantity * v_item.unit_price, 2);
    v_total := v_total + v_line_total;
  end loop;

  insert into procurement.purchase_orders (
    tenant_id, po_code, project_id, site_id, supplier_id, request_id,
    status, total_amount, currency, issued_by, expected_delivery_date, delivery_address, notes
  ) values (
    p_tenant_id, v_code, p_project_id, p_site_id, p_supplier_id, p_request_id,
    'issued', v_total, 'USD', v_membership_id, p_expected_delivery_date, p_delivery_address, p_notes
  ) returning * into v_po;

  -- Insert PO Items
  for v_item in select * from jsonb_to_recordset(p_items) as x(
    item_description text, quantity numeric, unit text, unit_price numeric
  ) loop
    v_po_item_id := gen_random_uuid();
    v_line_total := round(v_item.quantity * v_item.unit_price, 2);

    insert into procurement.purchase_order_items (
      id, tenant_id, po_id, item_description, quantity, unit, unit_price, line_total, received_quantity
    ) values (
      v_po_item_id, p_tenant_id, v_po.id, btrim(v_item.item_description), v_item.quantity, btrim(v_item.unit),
      v_item.unit_price, v_line_total, 0
    );
  end loop;

  -- Mark originating request as ordered
  if p_request_id is not null then
    update procurement.material_requests
    set status = 'ordered', updated_at = clock_timestamp()
    where tenant_id = p_tenant_id and id = p_request_id;
  end if;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id_audit, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'purchase_order.issued', 'purchase_order', v_po.id::text, 'succeeded',
    jsonb_build_object('po_code', v_po.po_code, 'total_amount', v_total, 'supplier_id', p_supplier_id, 'request_id', p_request_id)
  );

  return rpc_private.get_purchase_order(p_tenant_id, v_po.id);
end;
$$;
alter function rpc_private.create_purchase_order(uuid, text, uuid, uuid, uuid, uuid, date, text, text, jsonb, uuid, uuid) owner to m2_procurement_owner;
create or replace function public.create_purchase_order(
  p_tenant_id uuid,
  p_po_code text,
  p_project_id uuid,
  p_site_id uuid,
  p_supplier_id uuid,
  p_request_id uuid default null,
  p_expected_delivery_date date default null,
  p_delivery_address text default null,
  p_notes text default null,
  p_items jsonb default null,
  p_request_id_audit uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.create_purchase_order(
    p_tenant_id, p_po_code, p_project_id, p_site_id, p_supplier_id, p_request_id,
    p_expected_delivery_date, p_delivery_address, p_notes, p_items, p_request_id_audit, p_correlation_id
  );
end;
$$;
--------------------------------------------------------------------------------
-- 5.9 get_purchase_order
--------------------------------------------------------------------------------
create or replace function rpc_private.get_purchase_order(
  p_tenant_id uuid,
  p_po_id uuid
) returns jsonb
language plpgsql security definer stable set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_po record;
  v_items jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'procurement.read') then
    raise exception 'forbidden: caller lacks procurement.read permission' using errcode = '42501';
  end if;

  select po.*,
         p.name as project_name, p.project_code,
         s.name as site_name, s.site_code,
         sup.name as supplier_name, sup.supplier_code, sup.phone as supplier_phone,
         req.request_code,
         iss_i.email as issued_by_email
  into v_po
  from procurement.purchase_orders po
  join projects.projects p on (p.tenant_id, p.id) = (po.tenant_id, po.project_id)
  left join projects.sites s on (s.tenant_id, s.id) = (po.tenant_id, po.site_id)
  join procurement.suppliers sup on (sup.tenant_id, sup.id) = (po.tenant_id, po.supplier_id)
  left join procurement.material_requests req on (req.tenant_id, req.id) = (po.tenant_id, po.request_id)
  join iam.memberships iss_m on (iss_m.tenant_id, iss_m.id) = (po.tenant_id, po.issued_by)
  left join iam.identity_refs iss_i on iss_i.user_id = iss_m.user_id
  where po.tenant_id = p_tenant_id and po.id = p_po_id;

  if v_po.id is null then
    perform set_config('response.status', '404', true);
    raise exception 'purchase order not found' using errcode = 'P0002';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', i.id,
      'po_id', i.po_id,
      'item_description', i.item_description,
      'quantity', i.quantity,
      'unit', i.unit,
      'unit_price', i.unit_price,
      'line_total', i.line_total,
      'received_quantity', i.received_quantity
    ) order by i.id asc
  ), '[]'::jsonb)
  into v_items
  from procurement.purchase_order_items i
  where i.tenant_id = p_tenant_id and i.po_id = p_po_id;

  return jsonb_build_object(
    'id', v_po.id,
    'tenant_id', v_po.tenant_id,
    'po_code', v_po.po_code,
    'project_id', v_po.project_id,
    'project_name', v_po.project_name,
    'project_code', v_po.project_code,
    'site_id', v_po.site_id,
    'site_name', v_po.site_name,
    'site_code', v_po.site_code,
    'supplier_id', v_po.supplier_id,
    'supplier_name', v_po.supplier_name,
    'supplier_code', v_po.supplier_code,
    'supplier_phone', v_po.supplier_phone,
    'request_id', v_po.request_id,
    'request_code', v_po.request_code,
    'status', v_po.status,
    'total_amount', v_po.total_amount,
    'currency', v_po.currency,
    'issued_by', v_po.issued_by,
    'issued_by_email', v_po.issued_by_email,
    'issued_at', v_po.issued_at,
    'expected_delivery_date', v_po.expected_delivery_date,
    'delivery_address', v_po.delivery_address,
    'notes', v_po.notes,
    'items', v_items
  );
end;
$$;
alter function rpc_private.get_purchase_order(uuid, uuid) owner to m2_procurement_owner;
create or replace function public.get_purchase_order(
  p_tenant_id uuid,
  p_po_id uuid
) returns jsonb
language plpgsql security invoker stable set search_path = ''
as $$
begin
  return rpc_private.get_purchase_order(p_tenant_id, p_po_id);
end;
$$;
--------------------------------------------------------------------------------
-- 5.10 list_purchase_orders
--------------------------------------------------------------------------------
create or replace function rpc_private.list_purchase_orders(
  p_tenant_id uuid,
  p_project_id uuid default null,
  p_supplier_id uuid default null,
  p_status text default null
) returns jsonb
language plpgsql security definer stable set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_orders jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'procurement.read') then
    raise exception 'forbidden: caller lacks procurement.read permission' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', po.id,
      'tenant_id', po.tenant_id,
      'po_code', po.po_code,
      'project_id', po.project_id,
      'project_name', p.name,
      'project_code', p.project_code,
      'supplier_id', po.supplier_id,
      'supplier_name', sup.name,
      'request_id', po.request_id,
      'status', po.status,
      'total_amount', po.total_amount,
      'currency', po.currency,
      'expected_delivery_date', po.expected_delivery_date,
      'items_count', (select count(*) from procurement.purchase_order_items i where i.tenant_id = po.tenant_id and i.po_id = po.id),
      'issued_at', po.issued_at
    ) order by po.issued_at desc
  ), '[]'::jsonb)
  into v_orders
  from procurement.purchase_orders po
  join projects.projects p on (p.tenant_id, p.id) = (po.tenant_id, po.project_id)
  join procurement.suppliers sup on (sup.tenant_id, sup.id) = (po.tenant_id, po.supplier_id)
  where po.tenant_id = p_tenant_id
    and (p_project_id is null or po.project_id = p_project_id)
    and (p_supplier_id is null or po.supplier_id = p_supplier_id)
    and (p_status is null or po.status = p_status);

  return v_orders;
end;
$$;
alter function rpc_private.list_purchase_orders(uuid, uuid, uuid, text) owner to m2_procurement_owner;
create or replace function public.list_purchase_orders(
  p_tenant_id uuid,
  p_project_id uuid default null,
  p_supplier_id uuid default null,
  p_status text default null
) returns jsonb
language plpgsql security invoker stable set search_path = ''
as $$
begin
  return rpc_private.list_purchase_orders(p_tenant_id, p_project_id, p_supplier_id, p_status);
end;
$$;
--------------------------------------------------------------------------------
-- 5.11 confirm_goods_receipt (Site Delivery & Receipt Confirmation)
--------------------------------------------------------------------------------
create or replace function rpc_private.confirm_goods_receipt(
  p_tenant_id uuid,
  p_po_id uuid,
  p_receipt_code text,
  p_delivery_note_ref text,
  p_condition_notes text default null,
  p_discrepancy_reported boolean default false,
  p_items jsonb default null, -- array of { po_item_id, quantity_received, unit, remarks }
  p_request_id_audit uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_po record;
  v_code text;
  v_receipt record;
  v_item record;
  v_po_item record;
  v_receipt_item_id uuid;
  v_all_delivered boolean := true;
  v_any_received boolean := false;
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

  if not security.has_permission(p_tenant_id, 'procurement.receive') then
    raise exception 'forbidden: caller lacks procurement.receive permission' using errcode = '42501';
  end if;

  -- Lock PO for update
  select * into v_po from procurement.purchase_orders
  where tenant_id = p_tenant_id and id = p_po_id
  for update;

  if v_po.id is null then
    perform set_config('response.status', '404', true);
    raise exception 'purchase order not found' using errcode = 'P0002';
  end if;

  if v_po.status not in ('issued', 'partially_delivered') then
    perform set_config('response.status', '400', true);
    raise exception 'purchase order is already % and cannot accept new receipts', v_po.status using errcode = '22023';
  end if;

  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'at least one received item is required' using errcode = '22023';
  end if;

  v_code := upper(btrim(p_receipt_code));
  if v_code is null or v_code !~ '^[A-Z0-9_-]{2,30}$' then
    raise exception 'invalid receipt code' using errcode = '22023';
  end if;

  if exists (select 1 from procurement.goods_receipts where tenant_id = p_tenant_id and receipt_code = v_code) then
    perform set_config('response.status', '409', true);
    raise exception 'receipt code % already exists', v_code using errcode = '23505';
  end if;

  insert into procurement.goods_receipts (
    tenant_id, receipt_code, po_id, project_id, site_id, received_by,
    delivery_note_ref, status, condition_notes, discrepancy_reported
  ) values (
    p_tenant_id, v_code, p_po_id, v_po.project_id, v_po.site_id, v_membership_id,
    p_delivery_note_ref, 'confirmed', p_condition_notes, coalesce(p_discrepancy_reported, false)
  ) returning * into v_receipt;

  -- Process received items
  for v_item in select * from jsonb_to_recordset(p_items) as x(
    po_item_id uuid, quantity_received numeric, unit text, remarks text
  ) loop
    if v_item.quantity_received <= 0 then
      raise exception 'received quantity must be positive' using errcode = '22023';
    end if;

    select * into v_po_item from procurement.purchase_order_items
    where tenant_id = p_tenant_id and po_id = p_po_id and id = v_item.po_item_id
    for update;

    if v_po_item.id is null then
      raise exception 'item % not found in purchase order', v_item.po_item_id using errcode = '22023';
    end if;

    v_receipt_item_id := gen_random_uuid();
    insert into procurement.goods_receipt_items (
      id, tenant_id, receipt_id, po_item_id, quantity_received, unit, remarks
    ) values (
      v_receipt_item_id, p_tenant_id, v_receipt.id, v_item.po_item_id, v_item.quantity_received, btrim(v_item.unit), v_item.remarks
    );

    -- Update received quantity on PO line
    update procurement.purchase_order_items
    set received_quantity = received_quantity + v_item.quantity_received
    where tenant_id = p_tenant_id and id = v_item.po_item_id;
  end loop;

  -- Check if all items on PO are now fully received
  for v_po_item in select * from procurement.purchase_order_items where tenant_id = p_tenant_id and po_id = p_po_id loop
    if v_po_item.received_quantity < v_po_item.quantity then
      v_all_delivered := false;
    end if;
    if v_po_item.received_quantity > 0 then
      v_any_received := true;
    end if;
  end loop;

  update procurement.purchase_orders
  set status = case when v_all_delivered then 'delivered' else 'partially_delivered' end,
      updated_at = clock_timestamp(),
      version = version + 1
  where tenant_id = p_tenant_id and id = p_po_id;

  -- If PO originated from request, and PO is delivered, mark request fulfilled
  if v_all_delivered and v_po.request_id is not null then
    update procurement.material_requests
    set status = 'fulfilled', updated_at = clock_timestamp()
    where tenant_id = p_tenant_id and id = v_po.request_id;
  end if;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id_audit, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'goods_receipt.confirmed', 'goods_receipt', v_receipt.id::text, 'succeeded',
    jsonb_build_object('receipt_code', v_receipt.receipt_code, 'po_id', p_po_id, 'all_delivered', v_all_delivered)
  );

  return jsonb_build_object(
    'id', v_receipt.id,
    'tenant_id', v_receipt.tenant_id,
    'receipt_code', v_receipt.receipt_code,
    'po_id', v_receipt.po_id,
    'project_id', v_receipt.project_id,
    'site_id', v_receipt.site_id,
    'received_by', v_receipt.received_by,
    'received_at', v_receipt.received_at,
    'delivery_note_ref', v_receipt.delivery_note_ref,
    'status', v_receipt.status,
    'condition_notes', v_receipt.condition_notes,
    'discrepancy_reported', v_receipt.discrepancy_reported,
    'po_status', case when v_all_delivered then 'delivered' else 'partially_delivered' end
  );
end;
$$;
alter function rpc_private.confirm_goods_receipt(uuid, uuid, text, text, text, boolean, jsonb, uuid, uuid) owner to m2_procurement_owner;
create or replace function public.confirm_goods_receipt(
  p_tenant_id uuid,
  p_po_id uuid,
  p_receipt_code text,
  p_delivery_note_ref text,
  p_condition_notes text default null,
  p_discrepancy_reported boolean default false,
  p_items jsonb default null,
  p_request_id_audit uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  return rpc_private.confirm_goods_receipt(
    p_tenant_id, p_po_id, p_receipt_code, p_delivery_note_ref,
    p_condition_notes, p_discrepancy_reported, p_items, p_request_id_audit, p_correlation_id
  );
end;
$$;
--------------------------------------------------------------------------------
-- 5.12 list_goods_receipts
--------------------------------------------------------------------------------
create or replace function rpc_private.list_goods_receipts(
  p_tenant_id uuid,
  p_project_id uuid default null,
  p_po_id uuid default null
) returns jsonb
language plpgsql security definer stable set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_receipts jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'procurement.read') then
    raise exception 'forbidden: caller lacks procurement.read permission' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', gr.id,
      'tenant_id', gr.tenant_id,
      'receipt_code', gr.receipt_code,
      'po_id', gr.po_id,
      'po_code', po.po_code,
      'project_id', gr.project_id,
      'project_name', p.name,
      'site_id', gr.site_id,
      'site_name', s.name,
      'received_by', gr.received_by,
      'received_by_email', rec_i.email,
      'received_at', gr.received_at,
      'delivery_note_ref', gr.delivery_note_ref,
      'status', gr.status,
      'discrepancy_reported', gr.discrepancy_reported,
      'items_count', (select count(*) from procurement.goods_receipt_items i where i.tenant_id = gr.tenant_id and i.receipt_id = gr.id)
    ) order by gr.received_at desc
  ), '[]'::jsonb)
  into v_receipts
  from procurement.goods_receipts gr
  join procurement.purchase_orders po on (po.tenant_id, po.id) = (gr.tenant_id, gr.po_id)
  join projects.projects p on (p.tenant_id, p.id) = (gr.tenant_id, gr.project_id)
  left join projects.sites s on (s.tenant_id, s.id) = (gr.tenant_id, gr.site_id)
  join iam.memberships rec_m on (rec_m.tenant_id, rec_m.id) = (gr.tenant_id, gr.received_by)
  left join iam.identity_refs rec_i on rec_i.user_id = rec_m.user_id
  where gr.tenant_id = p_tenant_id
    and (p_project_id is null or gr.project_id = p_project_id)
    and (p_po_id is null or gr.po_id = p_po_id);

  return v_receipts;
end;
$$;
alter function rpc_private.list_goods_receipts(uuid, uuid, uuid) owner to m2_procurement_owner;
create or replace function public.list_goods_receipts(
  p_tenant_id uuid,
  p_project_id uuid default null,
  p_po_id uuid default null
) returns jsonb
language plpgsql security invoker stable set search_path = ''
as $$
begin
  return rpc_private.list_goods_receipts(p_tenant_id, p_project_id, p_po_id);
end;
$$;
-- 6. Permissions and Execution Grants
revoke all on function rpc_private.create_supplier(uuid, text, text, text, text, text, text, text, uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.list_suppliers(uuid, text) from public, anon, authenticated;
revoke all on function rpc_private.create_material_request(uuid, uuid, uuid, text, text, text, text, jsonb, uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.get_material_request(uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.list_material_requests(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function rpc_private.review_material_request(uuid, uuid, text, text, uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.approve_material_request(uuid, uuid, text, text, uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.create_purchase_order(uuid, text, uuid, uuid, uuid, uuid, date, text, text, jsonb, uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.get_purchase_order(uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.list_purchase_orders(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function rpc_private.confirm_goods_receipt(uuid, uuid, text, text, text, boolean, jsonb, uuid, uuid) from public, anon, authenticated;
revoke all on function rpc_private.list_goods_receipts(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function rpc_private.create_supplier(uuid, text, text, text, text, text, text, text, uuid, uuid) to authenticated;
grant execute on function rpc_private.list_suppliers(uuid, text) to authenticated;
grant execute on function rpc_private.create_material_request(uuid, uuid, uuid, text, text, text, text, jsonb, uuid, uuid) to authenticated;
grant execute on function rpc_private.get_material_request(uuid, uuid) to authenticated;
grant execute on function rpc_private.list_material_requests(uuid, uuid, uuid, text) to authenticated;
grant execute on function rpc_private.review_material_request(uuid, uuid, text, text, uuid, uuid) to authenticated;
grant execute on function rpc_private.approve_material_request(uuid, uuid, text, text, uuid, uuid) to authenticated;
grant execute on function rpc_private.create_purchase_order(uuid, text, uuid, uuid, uuid, uuid, date, text, text, jsonb, uuid, uuid) to authenticated;
grant execute on function rpc_private.get_purchase_order(uuid, uuid) to authenticated;
grant execute on function rpc_private.list_purchase_orders(uuid, uuid, uuid, text) to authenticated;
grant execute on function rpc_private.confirm_goods_receipt(uuid, uuid, text, text, text, boolean, jsonb, uuid, uuid) to authenticated;
grant execute on function rpc_private.list_goods_receipts(uuid, uuid, uuid) to authenticated;
grant execute on function public.create_supplier(uuid, text, text, text, text, text, text, text, uuid, uuid) to authenticated;
grant execute on function public.list_suppliers(uuid, text) to authenticated;
grant execute on function public.create_material_request(uuid, uuid, uuid, text, text, text, text, jsonb, uuid, uuid) to authenticated;
grant execute on function public.get_material_request(uuid, uuid) to authenticated;
grant execute on function public.list_material_requests(uuid, uuid, uuid, text) to authenticated;
grant execute on function public.review_material_request(uuid, uuid, text, text, uuid, uuid) to authenticated;
grant execute on function public.approve_material_request(uuid, uuid, text, text, uuid, uuid) to authenticated;
grant execute on function public.create_purchase_order(uuid, text, uuid, uuid, uuid, uuid, date, text, text, jsonb, uuid, uuid) to authenticated;
grant execute on function public.get_purchase_order(uuid, uuid) to authenticated;
grant execute on function public.list_purchase_orders(uuid, uuid, uuid, text) to authenticated;
grant execute on function public.confirm_goods_receipt(uuid, uuid, text, text, text, boolean, jsonb, uuid, uuid) to authenticated;
grant execute on function public.list_goods_receipts(uuid, uuid, uuid) to authenticated;
revoke m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner, m1_config_owner, m2_projects_owner, m2_procurement_owner from postgres;
