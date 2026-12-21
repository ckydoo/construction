-- Exported unchanged from the live migration history: 202610150033 m2_workforce_rpcs_and_wrappers.
-- Migration 0033: M2-005 Workforce & Timesheets List RPCs and Public Wrappers
-- Exposes all workforce operations via PostgREST-accessible public functions.

-- 1. List Workers
create or replace function rpc_private.list_workers(
  p_tenant_id uuid,
  p_trade_category text default null,
  p_status text default null,
  p_search text default null
)
returns jsonb
language plpgsql
security definer
set search_path = workforce, platform, iam, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_membership_id uuid;
  v_res jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'Active membership in tenant % required', p_tenant_id using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'workforce.read') then
    raise exception 'Permission workforce.read required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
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
      'national_id', w.national_id,
      'phone', w.phone,
      'email', w.email,
      'status', w.status,
      'metadata', w.metadata,
      'created_at', w.created_at,
      'updated_at', w.updated_at
    ) order by w.worker_number asc
  ), '[]'::jsonb)
  into v_res
  from workforce.workers w
  where w.tenant_id = p_tenant_id
    and (p_trade_category is null or w.trade_category = p_trade_category)
    and (p_status is null or w.status = p_status)
    and (
      p_search is null
      or w.first_name ilike '%' || p_search || '%'
      or w.last_name ilike '%' || p_search || '%'
      or w.worker_number ilike '%' || p_search || '%'
    );

  return v_res;
end;
$$;
alter function rpc_private.list_workers owner to m2_workforce_owner;
-- 2. List Worker Certifications
create or replace function rpc_private.list_worker_certifications(
  p_tenant_id uuid,
  p_worker_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = workforce, platform, iam, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_res jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'workforce.read') then
    raise exception 'Permission workforce.read required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'tenant_id', c.tenant_id,
      'worker_id', c.worker_id,
      'name', c.name,
      'certificate_number', c.certificate_number,
      'issuing_authority', c.issuing_authority,
      'issued_at', c.issued_at,
      'expires_at', c.expires_at,
      'verified', c.verified,
      'verified_by_user_id', c.verified_by_user_id,
      'created_at', c.created_at,
      'updated_at', c.updated_at
    ) order by c.issued_at desc
  ), '[]'::jsonb)
  into v_res
  from workforce.certifications c
  where c.tenant_id = p_tenant_id
    and c.worker_id = p_worker_id;

  return v_res;
end;
$$;
alter function rpc_private.list_worker_certifications owner to m2_workforce_owner;
-- 3. List Project Assignments
create or replace function rpc_private.list_project_assignments(
  p_tenant_id uuid,
  p_worker_id uuid default null,
  p_project_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = workforce, projects, platform, iam, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_res jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'workforce.read') then
    raise exception 'Permission workforce.read required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', a.id,
      'tenant_id', a.tenant_id,
      'worker_id', a.worker_id,
      'worker_name', trim(w.first_name) || ' ' || trim(w.last_name),
      'worker_number', w.worker_number,
      'trade_category', w.trade_category,
      'project_id', a.project_id,
      'project_name', p.name,
      'site_id', a.site_id,
      'site_name', s.name,
      'role_on_site', a.role_on_site,
      'effective_from', a.effective_from,
      'effective_to', a.effective_to,
      'status', a.status,
      'assigned_by_user_id', a.assigned_by_user_id,
      'created_at', a.created_at,
      'updated_at', a.updated_at
    ) order by a.effective_from desc
  ), '[]'::jsonb)
  into v_res
  from workforce.project_assignments a
  join workforce.workers w on (w.tenant_id, w.id) = (a.tenant_id, a.worker_id)
  join projects.projects p on (p.tenant_id, p.id) = (a.tenant_id, a.project_id)
  left join projects.sites s on (s.tenant_id, s.id) = (a.tenant_id, a.site_id)
  where a.tenant_id = p_tenant_id
    and (p_worker_id is null or a.worker_id = p_worker_id)
    and (p_project_id is null or a.project_id = p_project_id);

  return v_res;
end;
$$;
alter function rpc_private.list_project_assignments owner to m2_workforce_owner;
-- 4. List Daily Attendance
create or replace function rpc_private.list_daily_attendance(
  p_tenant_id uuid,
  p_site_id uuid default null,
  p_date date default null,
  p_worker_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = workforce, projects, platform, iam, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_res jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'workforce.read') then
    raise exception 'Permission workforce.read required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', att.id,
      'tenant_id', att.tenant_id,
      'worker_id', att.worker_id,
      'worker_name', trim(w.first_name) || ' ' || trim(w.last_name),
      'worker_number', w.worker_number,
      'trade_category', w.trade_category,
      'project_id', att.project_id,
      'project_name', p.name,
      'site_id', att.site_id,
      'site_name', s.name,
      'date', att.date,
      'status', att.status,
      'check_in_time', att.check_in_time,
      'check_out_time', att.check_out_time,
      'recorded_by_user_id', att.recorded_by_user_id,
      'notes', att.notes,
      'created_at', att.created_at,
      'updated_at', att.updated_at
    ) order by att.date desc, w.last_name asc
  ), '[]'::jsonb)
  into v_res
  from workforce.daily_attendance att
  join workforce.workers w on (w.tenant_id, w.id) = (att.tenant_id, att.worker_id)
  join projects.projects p on (p.tenant_id, p.id) = (att.tenant_id, att.project_id)
  join projects.sites s on (s.tenant_id, s.id) = (att.tenant_id, att.site_id)
  where att.tenant_id = p_tenant_id
    and (p_site_id is null or att.site_id = p_site_id)
    and (p_date is null or att.date = p_date)
    and (p_worker_id is null or att.worker_id = p_worker_id);

  return v_res;
end;
$$;
alter function rpc_private.list_daily_attendance owner to m2_workforce_owner;
-- 5. List Timesheets
create or replace function rpc_private.list_timesheets(
  p_tenant_id uuid,
  p_worker_id uuid default null,
  p_project_id uuid default null,
  p_status text default null
)
returns jsonb
language plpgsql
security definer
set search_path = workforce, projects, platform, iam, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_res jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'workforce.read') then
    raise exception 'Permission workforce.read required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', t.id,
      'tenant_id', t.tenant_id,
      'worker_id', t.worker_id,
      'worker_name', trim(w.first_name) || ' ' || trim(w.last_name),
      'worker_number', w.worker_number,
      'trade_category', w.trade_category,
      'project_id', t.project_id,
      'project_name', p.name,
      'site_id', t.site_id,
      'site_name', s.name,
      'period_start_date', t.period_start_date,
      'period_end_date', t.period_end_date,
      'status', t.status,
      'total_regular_hours', t.total_regular_hours,
      'total_overtime_hours', t.total_overtime_hours,
      'total_double_time_hours', t.total_double_time_hours,
      'total_hours', t.total_hours,
      'total_labour_cost', t.total_labour_cost,
      'submitted_by_user_id', t.submitted_by_user_id,
      'submitted_at', t.submitted_at,
      'approved_by_user_id', t.approved_by_user_id,
      'approved_at', t.approved_at,
      'rejection_reason', t.rejection_reason,
      'created_at', t.created_at,
      'updated_at', t.updated_at
    ) order by t.period_start_date desc
  ), '[]'::jsonb)
  into v_res
  from workforce.timesheets t
  join workforce.workers w on (w.tenant_id, w.id) = (t.tenant_id, t.worker_id)
  join projects.projects p on (p.tenant_id, p.id) = (t.tenant_id, t.project_id)
  join projects.sites s on (s.tenant_id, s.id) = (t.tenant_id, t.site_id)
  where t.tenant_id = p_tenant_id
    and (p_worker_id is null or t.worker_id = p_worker_id)
    and (p_project_id is null or t.project_id = p_project_id)
    and (p_status is null or t.status = p_status);

  return v_res;
end;
$$;
alter function rpc_private.list_timesheets owner to m2_workforce_owner;
-- 6. Get Timesheet Detail
create or replace function rpc_private.get_timesheet_detail(
  p_tenant_id uuid,
  p_timesheet_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = workforce, projects, platform, iam, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_ts jsonb;
  v_entries jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'workforce.read') then
    raise exception 'Permission workforce.read required' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'id', t.id,
    'tenant_id', t.tenant_id,
    'worker_id', t.worker_id,
    'worker_name', trim(w.first_name) || ' ' || trim(w.last_name),
    'worker_number', w.worker_number,
    'trade_category', w.trade_category,
    'project_id', t.project_id,
    'project_name', p.name,
    'site_id', t.site_id,
    'site_name', s.name,
    'period_start_date', t.period_start_date,
    'period_end_date', t.period_end_date,
    'status', t.status,
    'total_regular_hours', t.total_regular_hours,
    'total_overtime_hours', t.total_overtime_hours,
    'total_double_time_hours', t.total_double_time_hours,
    'total_hours', t.total_hours,
    'total_labour_cost', t.total_labour_cost,
    'submitted_by_user_id', t.submitted_by_user_id,
    'submitted_at', t.submitted_at,
    'approved_by_user_id', t.approved_by_user_id,
    'approved_at', t.approved_at,
    'rejection_reason', t.rejection_reason,
    'created_at', t.created_at,
    'updated_at', t.updated_at
  )
  into v_ts
  from workforce.timesheets t
  join workforce.workers w on (w.tenant_id, w.id) = (t.tenant_id, t.worker_id)
  join projects.projects p on (p.tenant_id, p.id) = (t.tenant_id, t.project_id)
  join projects.sites s on (s.tenant_id, s.id) = (t.tenant_id, t.site_id)
  where t.tenant_id = p_tenant_id and t.id = p_timesheet_id;

  if v_ts is null then
    raise exception 'Timesheet % not found in tenant %', p_timesheet_id, p_tenant_id using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', e.id,
      'tenant_id', e.tenant_id,
      'timesheet_id', e.timesheet_id,
      'date', e.date,
      'task_id', e.task_id,
      'task_code', tsk.task_code,
      'task_title', tsk.title,
      'regular_hours', e.regular_hours,
      'overtime_hours', e.overtime_hours,
      'double_time_hours', e.double_time_hours,
      'hourly_rate', e.hourly_rate,
      'entry_labour_cost', e.entry_labour_cost,
      'description', e.description,
      'created_at', e.created_at
    ) order by e.date asc
  ), '[]'::jsonb)
  into v_entries
  from workforce.timesheet_entries e
  left join projects.tasks tsk on (tsk.tenant_id, tsk.id) = (e.tenant_id, e.task_id)
  where e.tenant_id = p_tenant_id and e.timesheet_id = p_timesheet_id;

  return v_ts || jsonb_build_object('entries', v_entries);
end;
$$;
alter function rpc_private.get_timesheet_detail owner to m2_workforce_owner;
-- 7. Public Wrappers for PostgREST

create or replace function public.create_worker(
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
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.create_worker(
    p_tenant_id, p_worker_number, p_first_name, p_last_name, p_trade_category,
    p_employment_type, p_hourly_rate, p_daily_rate, p_currency, p_national_id,
    p_phone, p_email, p_status, p_metadata, p_request_id, p_correlation_id
  );
$$;
create or replace function public.list_workers(
  p_tenant_id uuid,
  p_trade_category text default null,
  p_status text default null,
  p_search text default null
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.list_workers(p_tenant_id, p_trade_category, p_status, p_search);
$$;
create or replace function public.create_worker_certification(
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
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.create_worker_certification(
    p_tenant_id, p_worker_id, p_name, p_certificate_number, p_issuing_authority,
    p_issued_at, p_expires_at, p_verified, p_request_id, p_correlation_id
  );
$$;
create or replace function public.list_worker_certifications(
  p_tenant_id uuid,
  p_worker_id uuid
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.list_worker_certifications(p_tenant_id, p_worker_id);
$$;
create or replace function public.assign_worker_to_project(
  p_tenant_id uuid,
  p_worker_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_role_on_site text default 'General Labourer',
  p_effective_from date default current_date,
  p_effective_to date default null,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.assign_worker_to_project(
    p_tenant_id, p_worker_id, p_project_id, p_site_id, p_role_on_site,
    p_effective_from, p_effective_to, p_request_id, p_correlation_id
  );
$$;
create or replace function public.list_project_assignments(
  p_tenant_id uuid,
  p_worker_id uuid default null,
  p_project_id uuid default null
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.list_project_assignments(p_tenant_id, p_worker_id, p_project_id);
$$;
create or replace function public.record_daily_attendance(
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
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.record_daily_attendance(
    p_tenant_id, p_worker_id, p_project_id, p_site_id, p_date, p_status,
    p_check_in_time, p_check_out_time, p_notes, p_request_id, p_correlation_id
  );
$$;
create or replace function public.list_daily_attendance(
  p_tenant_id uuid,
  p_site_id uuid default null,
  p_date date default null,
  p_worker_id uuid default null
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.list_daily_attendance(p_tenant_id, p_site_id, p_date, p_worker_id);
$$;
create or replace function public.submit_timesheet(
  p_tenant_id uuid,
  p_worker_id uuid,
  p_project_id uuid,
  p_site_id uuid,
  p_period_start_date date,
  p_period_end_date date,
  p_entries jsonb,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.submit_timesheet(
    p_tenant_id, p_worker_id, p_project_id, p_site_id, p_period_start_date,
    p_period_end_date, p_entries, p_request_id, p_correlation_id
  );
$$;
create or replace function public.list_timesheets(
  p_tenant_id uuid,
  p_worker_id uuid default null,
  p_project_id uuid default null,
  p_status text default null
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.list_timesheets(p_tenant_id, p_worker_id, p_project_id, p_status);
$$;
create or replace function public.get_timesheet_detail(
  p_tenant_id uuid,
  p_timesheet_id uuid
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.get_timesheet_detail(p_tenant_id, p_timesheet_id);
$$;
create or replace function public.approve_timesheet(
  p_tenant_id uuid,
  p_timesheet_id uuid,
  p_decision text,
  p_rejection_reason text default null,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.approve_timesheet(
    p_tenant_id, p_timesheet_id, p_decision, p_rejection_reason, p_request_id, p_correlation_id
  );
$$;
-- Enhanced Labour Cost and Workforce Summary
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
  v_tot_workers bigint := 0;
  v_act_workers bigint := 0;
  v_pres_today bigint := 0;
  v_abs_today bigint := 0;
  v_tot_hours numeric(12,2) := 0;
  v_tot_cost numeric(14,2) := 0;
  v_trade_breakdown jsonb;
  v_site_breakdown jsonb;
  v_today date := current_date;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'workforce.read') then
    raise exception 'Permission workforce.read required' using errcode = '42501';
  end if;

  select count(*), count(*) filter (where status = 'active')
  into v_tot_workers, v_act_workers
  from workforce.workers
  where tenant_id = p_tenant_id;

  select
    count(*) filter (where status in ('present', 'half_day')),
    count(*) filter (where status = 'absent')
  into v_pres_today, v_abs_today
  from workforce.daily_attendance
  where tenant_id = p_tenant_id and date = v_today;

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
      coalesce(sum(t.total_hours), 0.00) as total_hours,
      coalesce(sum(t.total_labour_cost), 0.00) as total_cost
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
      coalesce(sum(t.total_hours), 0.00) as total_hours,
      coalesce(sum(t.total_labour_cost), 0.00) as total_cost
    from workforce.timesheets t
    join projects.sites s on s.id = t.site_id and s.tenant_id = t.tenant_id
    where t.tenant_id = p_tenant_id
      and t.status = 'approved'
      and (p_project_id is null or t.project_id = p_project_id)
    group by s.id, s.name
  ) sub;

  return jsonb_build_object(
    'total_workers', v_tot_workers,
    'active_workers', v_act_workers,
    'present_today', v_pres_today,
    'absent_today', v_abs_today,
    'total_approved_hours', v_tot_hours,
    'total_labour_cost', v_tot_cost,
    'trades', v_trade_breakdown,
    'sites', v_site_breakdown
  );
end;
$$;
alter function rpc_private.get_workforce_labour_cost_summary owner to m2_workforce_owner;
create or replace function public.get_workforce_labour_cost_summary(
  p_tenant_id uuid,
  p_project_id uuid default null
) returns jsonb language sql security definer set search_path = '' as $$
  select rpc_private.get_workforce_labour_cost_summary(p_tenant_id, p_project_id);
$$;
-- 8. Grants
grant execute on function public.create_worker to authenticated, service_role;
grant execute on function public.list_workers to authenticated, service_role;
grant execute on function public.create_worker_certification to authenticated, service_role;
grant execute on function public.list_worker_certifications to authenticated, service_role;
grant execute on function public.assign_worker_to_project to authenticated, service_role;
grant execute on function public.list_project_assignments to authenticated, service_role;
grant execute on function public.record_daily_attendance to authenticated, service_role;
grant execute on function public.list_daily_attendance to authenticated, service_role;
grant execute on function public.submit_timesheet to authenticated, service_role;
grant execute on function public.list_timesheets to authenticated, service_role;
grant execute on function public.get_timesheet_detail to authenticated, service_role;
grant execute on function public.approve_timesheet to authenticated, service_role;
grant execute on function public.get_workforce_labour_cost_summary to authenticated, service_role;
