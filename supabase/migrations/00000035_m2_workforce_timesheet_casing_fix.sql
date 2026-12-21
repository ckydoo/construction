-- Exported unchanged from the live migration history: 202610150035 m2_workforce_timesheet_casing_fix.
-- Migration 0035: M2-005 Workforce Timesheet Entries Key Casing Support
-- Supports both camelCase (regularHours) and snake_case (regular_hours) in submit_timesheet entries.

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
  v_membership_id uuid;
  v_worker_rate numeric(12,2);
  v_timesheet_id uuid;
  v_entry jsonb;
  v_entry_date date;
  v_task_id_raw text;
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

  v_membership_id := security.active_membership_id(p_tenant_id);

  if not (security.has_permission(p_tenant_id, 'workforce.log_timesheet') or security.has_permission(p_tenant_id, 'workforce.manage')) then
    raise exception 'Permission workforce.log_timesheet or workforce.manage required' using errcode = '42501';
  end if;

  select hourly_rate into v_worker_rate
  from workforce.workers
  where tenant_id = p_tenant_id and id = p_worker_id;

  if v_worker_rate is null then
    raise exception 'Worker % not found in tenant %', p_worker_id, p_tenant_id using errcode = '22023';
  end if;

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

  for v_entry in select * from jsonb_array_elements(p_entries)
  loop
    v_entry_date := (v_entry->>'date')::date;
    if v_entry_date is null or v_entry_date < p_period_start_date or v_entry_date > p_period_end_date then
      raise exception 'Entry date % is outside period range', v_entry->>'date' using errcode = '22023';
    end if;

    v_task_id_raw := coalesce(v_entry->>'task_id', v_entry->>'taskId');
    v_task_id := null;
    if v_task_id_raw is not null and trim(v_task_id_raw) <> '' then
      v_task_id := v_task_id_raw::uuid;
      if not exists (select 1 from projects.tasks where tenant_id = p_tenant_id and project_id = p_project_id and id = v_task_id) then
        raise exception 'Task % does not belong to project %', v_task_id, p_project_id using errcode = '22023';
      end if;
    end if;

    v_reg_hours := coalesce(
      (v_entry->>'regular_hours')::numeric,
      (v_entry->>'regularHours')::numeric,
      0.00
    );
    v_ot_hours := coalesce(
      (v_entry->>'overtime_hours')::numeric,
      (v_entry->>'overtimeHours')::numeric,
      0.00
    );
    v_dt_hours := coalesce(
      (v_entry->>'double_time_hours')::numeric,
      (v_entry->>'doubleTimeHours')::numeric,
      0.00
    );

    if v_reg_hours < 0 or v_ot_hours < 0 or v_dt_hours < 0 then
      raise exception 'Hours cannot be negative' using errcode = '22023';
    end if;

    if (v_reg_hours + v_ot_hours + v_dt_hours) > 24 then
      raise exception 'Total daily hours cannot exceed 24' using errcode = '22023';
    end if;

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
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  )
  values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'workforce.timesheet_submitted', 'timesheet', v_timesheet_id::text, 'succeeded',
    jsonb_build_object(
      'timesheet_id', v_timesheet_id,
      'worker_id', p_worker_id,
      'project_id', p_project_id,
      'total_hours', v_tot_hours,
      'total_labour_cost', v_tot_cost
    )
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
