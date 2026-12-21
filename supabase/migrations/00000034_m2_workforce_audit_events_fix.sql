-- Exported unchanged from the live migration history: 202610150034 m2_workforce_audit_events_fix.
-- Migration 0034: M2-005 Workforce Audit Events Schema Conformance Fix
-- Corrects audit_events insert statements in all workforce RPC functions to match operations.audit_events columns:
-- (id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id, request_id, correlation_id, action, target_type, target_id, outcome, details)

-- 1. Create Worker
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
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  )
  values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'workforce.worker_created', 'worker', v_worker_id::text, 'succeeded',
    jsonb_build_object(
      'worker_id', v_worker_id,
      'worker_number', p_worker_number,
      'name', trim(p_first_name) || ' ' || trim(p_last_name),
      'trade_category', p_trade_category,
      'hourly_rate', p_hourly_rate
    )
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
-- 2. Record Worker Certification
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
  v_membership_id uuid;
  v_cert_id uuid;
  v_result jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);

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
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  )
  values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'workforce.certification_added', 'worker_certification', v_cert_id::text, 'succeeded',
    jsonb_build_object(
      'cert_id', v_cert_id,
      'worker_id', p_worker_id,
      'name', p_name,
      'verified', p_verified
    )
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
-- 3. Assign Worker to Project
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
  v_membership_id uuid;
  v_assignment_id uuid;
  v_result jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);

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
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  )
  values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'workforce.worker_assigned', 'project_assignment', v_assignment_id::text, 'succeeded',
    jsonb_build_object(
      'assignment_id', v_assignment_id,
      'worker_id', p_worker_id,
      'project_id', p_project_id,
      'site_id', p_site_id,
      'role_on_site', p_role_on_site
    )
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
-- 4. Record Daily Site Attendance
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
  v_membership_id uuid;
  v_attendance_id uuid;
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
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  )
  values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'workforce.attendance_recorded', 'daily_attendance', v_attendance_id::text, 'succeeded',
    jsonb_build_object(
      'attendance_id', v_attendance_id,
      'worker_id', p_worker_id,
      'site_id', p_site_id,
      'date', p_date,
      'status', coalesce(p_status, 'present')
    )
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
-- 5. Submit Timesheet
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
-- 6. Approve Timesheet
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
  v_membership_id uuid;
  v_cur_status text;
  v_result jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);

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
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  )
  values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'workforce.timesheet_' || p_decision, 'timesheet', p_timesheet_id::text, 'succeeded',
    jsonb_build_object(
      'timesheet_id', p_timesheet_id,
      'decision', p_decision,
      'rejection_reason', p_rejection_reason
    )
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
