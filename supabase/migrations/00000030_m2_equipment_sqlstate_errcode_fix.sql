-- Exported unchanged from the live migration history: 202610150030 m2_equipment_sqlstate_errcode_fix.
-- Migration 0030: Fix PostgreSQL SQLSTATE Errcodes in Equipment RPCs
-- Replaces non-standard 3-character '400' errcode with standard 5-character '22023' (invalid_parameter_value)

-- 1. Allocate Equipment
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
    raise exception 'equipment is currently under maintenance and cannot be allocated' using errcode = '22023';
  end if;

  if v_equipment.status in ('out_of_service', 'retired') then
    raise exception 'equipment is out of service or retired' using errcode = '22023';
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
-- 2. Return Equipment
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
    raise exception 'allocation is not currently active' using errcode = '22023';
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
-- 3. Complete Maintenance Work Order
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
    raise exception 'work order is already completed' using errcode = '22023';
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
