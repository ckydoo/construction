-- Exported unchanged from the live migration history: 202610150041 m2_financial_sync_fuel_fix.
-- Migration: 202610150041_m2_financial_sync_fuel_fix.sql
-- Description: Fix sync_project_actual_costs equipment fuel logs date column reference (fl.log_date instead of fl.logged_at)

create or replace function rpc_private.sync_project_actual_costs(
  p_tenant_id uuid,
  p_project_id uuid,
  p_request_id uuid default null,
  p_correlation_id uuid default null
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
      w.currency,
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
        coalesce(v_rec.currency, 'USD'),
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
      wo.completed_at::date as completed_date,
      coalesce(eq.name, eq.asset_code) as asset_name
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
        'USD',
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
      fl.site_id,
      fl.log_date as fuel_date,
      fl.total_cost,
      coalesce(eq.name, eq.asset_code) as asset_name
    from equipment.fuel_logs fl
    join equipment.equipment eq on eq.id = fl.equipment_id
    where fl.tenant_id = p_tenant_id
      and fl.project_id = p_project_id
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
      v_rec.site_id,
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
