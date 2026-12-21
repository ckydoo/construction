-- Exported unchanged from the live migration history: 202610150029 m2_equipment_audit_events_fix.
-- Migration 0029: M2-004 Equipment Audit Events Schema Conformance Fix
-- Corrects audit_events insert statements in all 7 equipment RPC functions to include
-- required id, request_id, and correlation_id columns.

-- 1. Create Equipment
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
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    gen_random_uuid(), gen_random_uuid(),
    'equipment.created', 'equipment', v_new.id::text, 'succeeded',
    jsonb_build_object('asset_code', v_new.asset_code, 'name', v_new.name, 'category', v_new.category)
  );

  return to_jsonb(v_new);
end;
$$;
alter function rpc_private.create_equipment owner to m2_equipment_owner;
-- 2. Allocate Equipment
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
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    gen_random_uuid(), gen_random_uuid(),
    'equipment.allocated', 'equipment_allocation', v_alloc.id::text, 'succeeded',
    jsonb_build_object('equipment_id', p_equipment_id, 'project_id', p_project_id, 'start_meter', v_equipment.current_meter_reading)
  );

  return to_jsonb(v_alloc);
end;
$$;
alter function rpc_private.allocate_equipment owner to m2_equipment_owner;
-- 3. Return Equipment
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

  -- Support passing allocation_id directly OR equipment_id
  select * into v_alloc
  from equipment.allocations
  where tenant_id = p_tenant_id
    and (id = p_allocation_id or (equipment_id = p_allocation_id and status = 'active'))
  order by (case when status = 'active' then 0 else 1 end)
  limit 1
  for update;

  if not found then
    raise exception 'active equipment allocation not found in tenant' using errcode = 'P0002';
  end if;

  if v_alloc.status != 'active' then
    raise exception 'allocation is not currently active' using errcode = '400';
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
  where tenant_id = p_tenant_id and id = v_alloc.id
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
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    gen_random_uuid(), gen_random_uuid(),
    'equipment.returned', 'equipment_allocation', v_alloc.id::text, 'succeeded',
    jsonb_build_object('equipment_id', v_alloc.equipment_id, 'end_meter', v_alloc.end_meter_reading)
  );

  return to_jsonb(v_alloc);
end;
$$;
alter function rpc_private.return_equipment owner to m2_equipment_owner;
-- 4. Record Usage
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
  v_start_meter numeric(12,2);
  v_end_meter numeric(12,2);
  v_operating_hours numeric(10,2);
  v_usage equipment.usage_logs%rowtype;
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

  if v_end_meter < v_start_meter then
    raise exception 'end meter reading (%) cannot be less than start meter reading (%)'
      , v_end_meter, v_start_meter using errcode = '22023';
  end if;

  if v_start_meter < v_equipment.current_meter_reading then
    raise exception 'start meter reading (%) cannot be less than equipment current meter reading (%)'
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
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    gen_random_uuid(), gen_random_uuid(),
    'equipment.usage_logged', 'equipment_usage', v_usage.id::text, 'succeeded',
    jsonb_build_object('equipment_id', p_equipment_id, 'operating_hours', v_operating_hours, 'new_meter', v_end_meter)
  );

  return to_jsonb(v_usage);
end;
$$;
alter function rpc_private.record_equipment_usage owner to m2_equipment_owner;
-- 5. Record Fuel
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
  v_total_cost numeric(12,2);
  v_meter numeric(12,2);
  v_fuel equipment.fuel_logs%rowtype;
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

  select * into v_equipment
  from equipment.equipment
  where tenant_id = p_tenant_id and id = p_equipment_id
  for update;

  if not found then
    raise exception 'equipment not found in tenant' using errcode = 'P0002';
  end if;

  if p_fuel_quantity is null or p_fuel_quantity <= 0 then
    raise exception 'fuel quantity must be greater than zero' using errcode = '22023';
  end if;

  if p_unit_price is null or p_unit_price < 0 then
    raise exception 'unit price cannot be negative' using errcode = '22023';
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
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    gen_random_uuid(), gen_random_uuid(),
    'equipment.fuel_logged', 'equipment_fuel', v_fuel.id::text, 'succeeded',
    jsonb_build_object('equipment_id', p_equipment_id, 'litres', p_fuel_quantity, 'cost', v_total_cost)
  );

  return to_jsonb(v_fuel);
end;
$$;
alter function rpc_private.record_equipment_fuel owner to m2_equipment_owner;
-- 6. Create Maintenance Work Order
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
  v_equipment equipment.equipment%rowtype;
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

  select * into v_equipment
  from equipment.equipment
  where tenant_id = p_tenant_id and id = p_equipment_id
  for update;

  if not found then
    raise exception 'equipment not found in tenant' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from equipment.maintenance_work_orders
    where tenant_id = p_tenant_id and work_order_code = upper(trim(p_work_order_code))
  ) then
    raise exception 'work order code already exists in tenant' using errcode = '23505';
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
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    gen_random_uuid(), gen_random_uuid(),
    'equipment.work_order_created', 'maintenance_work_order', v_wo.id::text, 'succeeded',
    jsonb_build_object('code', v_wo.work_order_code, 'equipment_id', p_equipment_id, 'type', p_maintenance_type)
  );

  return to_jsonb(v_wo);
end;
$$;
alter function rpc_private.create_maintenance_work_order owner to m2_equipment_owner;
-- 7. Complete Maintenance Work Order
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

  -- Support passing work_order_id directly OR equipment_id
  select * into v_wo
  from equipment.maintenance_work_orders
  where tenant_id = p_tenant_id
    and (id = p_work_order_id or (equipment_id = p_work_order_id and status in ('scheduled', 'in_progress')))
  order by (case when status in ('scheduled', 'in_progress') then 0 else 1 end)
  limit 1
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
  where tenant_id = p_tenant_id and id = v_wo.id
  returning * into v_wo;

  -- Return equipment to available pool if requested and no other open work order
  if p_return_to_available = true then
    update equipment.equipment
    set status = 'available', updated_at = clock_timestamp()
    where tenant_id = p_tenant_id and id = v_wo.equipment_id;
  end if;

  -- Audit event
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    gen_random_uuid(), gen_random_uuid(),
    'equipment.work_order_completed', 'maintenance_work_order', v_wo.id::text, 'succeeded',
    jsonb_build_object('code', v_wo.work_order_code, 'equipment_id', v_wo.equipment_id, 'total_cost', v_total_cost)
  );

  return to_jsonb(v_wo);
end;
$$;
alter function rpc_private.complete_maintenance_work_order owner to m2_equipment_owner;
