-- Exported unchanged from the live migration history: 202610150018 m2_projects_rpc_fixes.
-- M2 Project Management: Identity Refs column fix and canonical identity synchronization
-- Migration 0018: Redefines create_project, create_site, create_task, submit_daily_progress, list_project_members, list_tasks, list_daily_progress

grant m2_projects_owner to postgres;
--------------------------------------------------------------------------------
-- 1. rpc_private.create_project
--------------------------------------------------------------------------------
create or replace function rpc_private.create_project(
  p_tenant_id uuid,
  p_project_code text,
  p_name text,
  p_description text default null,
  p_client_name text default null,
  p_budget numeric default 0,
  p_currency text default 'USD',
  p_funding_model text default 'client_funded',
  p_start_date date default null,
  p_end_date date default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_project record;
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

  if not security.has_permission(p_tenant_id, 'projects.manage') then
    raise exception 'forbidden: caller lacks projects.manage permission' using errcode = '42501';
  end if;

  -- Ensure identity_ref exists with canonical schema
  insert into iam.identity_refs (user_id, email, email_verified_at, identity_state)
  values (v_user.user_id, lower(btrim(v_user.email)), v_user.email_verified_at, 'active')
  on conflict (user_id) do update set
    email = lower(btrim(excluded.email)),
    email_verified_at = excluded.email_verified_at,
    identity_state = 'active',
    last_synced_at = statement_timestamp();

  -- Duplicate project_code check
  if exists (select 1 from projects.projects where tenant_id = p_tenant_id and project_code = upper(btrim(p_project_code))) then
    perform set_config('response.status', '409', true);
    raise exception 'a project with code % already exists in this tenant', p_project_code using errcode = '23505';
  end if;

  insert into projects.projects (
    tenant_id, project_code, name, description, client_name,
    budget, currency, funding_model, start_date, end_date,
    created_by, updated_by
  ) values (
    p_tenant_id, upper(btrim(p_project_code)), btrim(p_name), p_description, btrim(p_client_name),
    coalesce(p_budget, 0), coalesce(upper(btrim(p_currency)), 'USD'), coalesce(p_funding_model, 'client_funded'),
    p_start_date, p_end_date, v_user.user_id, v_user.user_id
  )
  returning * into v_project;

  -- Audit log
  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'project.created', 'project', v_project.id::text, 'succeeded',
    jsonb_build_object('project_code', v_project.project_code, 'name', v_project.name, 'budget', v_project.budget)
  );

  -- Outbox event
  insert into operations.outbox_events (
    tenant_id, aggregate_type, aggregate_id, event_type, event_version, payload, request_id
  ) values (
    p_tenant_id, 'project', v_project.id::text, 'project.created', 1,
    jsonb_build_object('project_id', v_project.id, 'project_code', v_project.project_code, 'name', v_project.name),
    coalesce(p_request_id, gen_random_uuid())
  );

  perform set_config('response.status', '201', true);
  return jsonb_build_object(
    'id', v_project.id,
    'tenant_id', v_project.tenant_id,
    'project_code', v_project.project_code,
    'name', v_project.name,
    'description', v_project.description,
    'client_name', v_project.client_name,
    'status', v_project.status,
    'currency', v_project.currency,
    'budget', v_project.budget,
    'funding_model', v_project.funding_model,
    'start_date', v_project.start_date,
    'end_date', v_project.end_date,
    'created_at', v_project.created_at,
    'version', v_project.version
  );
end;
$$;
alter function rpc_private.create_project(uuid, text, text, text, text, numeric, text, text, date, date, uuid, uuid) owner to m2_projects_owner;
--------------------------------------------------------------------------------
-- 2. rpc_private.create_site
--------------------------------------------------------------------------------
create or replace function rpc_private.create_site(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_code text,
  p_name text,
  p_address text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_site record;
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

  if not security.has_permission(p_tenant_id, 'sites.manage') then
    raise exception 'forbidden: caller lacks sites.manage permission' using errcode = '42501';
  end if;

  -- Ensure identity_ref exists
  insert into iam.identity_refs (user_id, email, email_verified_at, identity_state)
  values (v_user.user_id, lower(btrim(v_user.email)), v_user.email_verified_at, 'active')
  on conflict (user_id) do update set
    email = lower(btrim(excluded.email)),
    email_verified_at = excluded.email_verified_at,
    identity_state = 'active',
    last_synced_at = statement_timestamp();

  -- Ensure project exists in tenant
  if not exists (select 1 from projects.projects where tenant_id = p_tenant_id and id = p_project_id) then
    perform set_config('response.status', '404', true);
    raise exception 'project not found in tenant' using errcode = 'P0002';
  end if;

  if exists (select 1 from projects.sites where tenant_id = p_tenant_id and project_id = p_project_id and site_code = upper(btrim(p_site_code))) then
    perform set_config('response.status', '409', true);
    raise exception 'site code % already exists for this project', p_site_code using errcode = '23505';
  end if;

  insert into projects.sites (
    tenant_id, project_id, site_code, name, address, created_by, updated_by
  ) values (
    p_tenant_id, p_project_id, upper(btrim(p_site_code)), btrim(p_name), btrim(p_address), v_user.user_id, v_user.user_id
  )
  returning * into v_site;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'site.created', 'site', v_site.id::text, 'succeeded',
    jsonb_build_object('project_id', p_project_id, 'site_code', v_site.site_code, 'name', v_site.name)
  );

  perform set_config('response.status', '201', true);
  return jsonb_build_object(
    'id', v_site.id,
    'tenant_id', v_site.tenant_id,
    'project_id', v_site.project_id,
    'site_code', v_site.site_code,
    'name', v_site.name,
    'address', v_site.address,
    'status', v_site.status,
    'created_at', v_site.created_at
  );
end;
$$;
alter function rpc_private.create_site(uuid, uuid, text, text, text, uuid, uuid) owner to m2_projects_owner;
--------------------------------------------------------------------------------
-- 3. rpc_private.create_task
--------------------------------------------------------------------------------
create or replace function rpc_private.create_task(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_task_code text default null,
  p_title text default null,
  p_description text default null,
  p_priority text default 'medium',
  p_due_date date default null,
  p_assigned_to uuid default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_task record;
  v_code text;
  v_seq integer;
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

  if not security.has_permission(p_tenant_id, 'tasks.manage') then
    raise exception 'forbidden: caller lacks tasks.manage permission' using errcode = '42501';
  end if;

  if p_title is null or char_length(btrim(p_title)) < 1 then
    raise exception 'task title is required' using errcode = '22023';
  end if;

  -- Ensure identity_ref exists
  insert into iam.identity_refs (user_id, email, email_verified_at, identity_state)
  values (v_user.user_id, lower(btrim(v_user.email)), v_user.email_verified_at, 'active')
  on conflict (user_id) do update set
    email = lower(btrim(excluded.email)),
    email_verified_at = excluded.email_verified_at,
    identity_state = 'active',
    last_synced_at = statement_timestamp();

  -- Verify project exists
  if not exists (select 1 from projects.projects where tenant_id = p_tenant_id and id = p_project_id) then
    perform set_config('response.status', '404', true);
    raise exception 'project not found in tenant' using errcode = 'P0002';
  end if;

  -- Verify site if provided
  if p_site_id is not null and not exists (select 1 from projects.sites where tenant_id = p_tenant_id and id = p_site_id and project_id = p_project_id) then
    perform set_config('response.status', '404', true);
    raise exception 'site not found in project' using errcode = 'P0002';
  end if;

  -- Auto-generate task_code if omitted
  if p_task_code is null or btrim(p_task_code) = '' then
    select count(*) + 1 into v_seq from projects.tasks where tenant_id = p_tenant_id and project_id = p_project_id;
    v_code := 'TSK-' || lpad(v_seq::text, 3, '0');
  else
    v_code := upper(btrim(p_task_code));
  end if;

  if exists (select 1 from projects.tasks where tenant_id = p_tenant_id and project_id = p_project_id and task_code = v_code) then
    perform set_config('response.status', '409', true);
    raise exception 'task code % already exists in project', v_code using errcode = '23505';
  end if;

  insert into projects.tasks (
    tenant_id, project_id, site_id, task_code, title, description,
    priority, due_date, assigned_to, created_by, updated_by
  ) values (
    p_tenant_id, p_project_id, p_site_id, v_code, btrim(p_title), p_description,
    coalesce(p_priority, 'medium'), p_due_date, p_assigned_to, v_user.user_id, v_user.user_id
  )
  returning * into v_task;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'task.created', 'task', v_task.id::text, 'succeeded',
    jsonb_build_object('project_id', p_project_id, 'task_code', v_task.task_code, 'title', v_task.title)
  );

  perform set_config('response.status', '201', true);
  return jsonb_build_object(
    'id', v_task.id,
    'tenant_id', v_task.tenant_id,
    'project_id', v_task.project_id,
    'site_id', v_task.site_id,
    'task_code', v_task.task_code,
    'title', v_task.title,
    'description', v_task.description,
    'status', v_task.status,
    'priority', v_task.priority,
    'progress_percent', v_task.progress_percent,
    'due_date', v_task.due_date,
    'assigned_to', v_task.assigned_to,
    'created_at', v_task.created_at
  );
end;
$$;
alter function rpc_private.create_task(uuid, uuid, uuid, text, text, text, text, date, uuid, uuid, uuid) owner to m2_projects_owner;
--------------------------------------------------------------------------------
-- 4. rpc_private.submit_daily_progress
--------------------------------------------------------------------------------
create or replace function rpc_private.submit_daily_progress(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_report_date date default null,
  p_summary text default null,
  p_work_performed text default null,
  p_weather_condition text default null,
  p_workers_count integer default 0,
  p_blockers text default null,
  p_request_id uuid default null,
  p_correlation_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_report record;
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

  if not security.has_permission(p_tenant_id, 'progress.create') then
    raise exception 'forbidden: caller lacks progress.create permission' using errcode = '42501';
  end if;

  if p_summary is null or char_length(btrim(p_summary)) < 1 then
    raise exception 'daily progress summary is required' using errcode = '22023';
  end if;

  -- Ensure identity_ref exists
  insert into iam.identity_refs (user_id, email, email_verified_at, identity_state)
  values (v_user.user_id, lower(btrim(v_user.email)), v_user.email_verified_at, 'active')
  on conflict (user_id) do update set
    email = lower(btrim(excluded.email)),
    email_verified_at = excluded.email_verified_at,
    identity_state = 'active',
    last_synced_at = statement_timestamp();

  -- Verify project exists
  if not exists (select 1 from projects.projects where tenant_id = p_tenant_id and id = p_project_id) then
    perform set_config('response.status', '404', true);
    raise exception 'project not found in tenant' using errcode = 'P0002';
  end if;

  -- Verify site if provided
  if p_site_id is not null and not exists (select 1 from projects.sites where tenant_id = p_tenant_id and id = p_site_id and project_id = p_project_id) then
    perform set_config('response.status', '404', true);
    raise exception 'site not found in project' using errcode = 'P0002';
  end if;

  insert into projects.daily_progress (
    tenant_id, project_id, site_id, report_date, summary, work_performed,
    weather_condition, workers_count, blockers, status, submitted_by, updated_by
  ) values (
    p_tenant_id, p_project_id, p_site_id, coalesce(p_report_date, current_date),
    btrim(p_summary), p_work_performed, p_weather_condition, coalesce(p_workers_count, 0),
    p_blockers, 'submitted', v_user.user_id, v_user.user_id
  )
  returning * into v_report;

  v_audit_id := gen_random_uuid();
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    v_audit_id, p_tenant_id, 'tenant', clock_timestamp(), v_user.user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'daily_progress.submitted', 'daily_progress', v_report.id::text, 'succeeded',
    jsonb_build_object('project_id', p_project_id, 'report_date', v_report.report_date, 'summary', v_report.summary)
  );

  perform set_config('response.status', '201', true);
  return jsonb_build_object(
    'id', v_report.id,
    'tenant_id', v_report.tenant_id,
    'project_id', v_report.project_id,
    'site_id', v_report.site_id,
    'report_date', v_report.report_date,
    'summary', v_report.summary,
    'work_performed', v_report.work_performed,
    'weather_condition', v_report.weather_condition,
    'workers_count', v_report.workers_count,
    'blockers', v_report.blockers,
    'status', v_report.status,
    'created_at', v_report.created_at
  );
end;
$$;
alter function rpc_private.submit_daily_progress(uuid, uuid, uuid, date, text, text, text, integer, text, uuid, uuid) owner to m2_projects_owner;
--------------------------------------------------------------------------------
-- 5. rpc_private.list_project_members
--------------------------------------------------------------------------------
create or replace function rpc_private.list_project_members(
  p_tenant_id uuid,
  p_project_id uuid
) returns jsonb
language plpgsql security definer stable set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_members jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'projects.read') then
    raise exception 'forbidden: caller lacks projects.read permission' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', pm.id,
      'tenant_id', pm.tenant_id,
      'project_id', pm.project_id,
      'membership_id', pm.membership_id,
      'user_id', m.user_id,
      'email', i.email,
      'project_role', pm.project_role,
      'status', pm.status,
      'assigned_at', pm.assigned_at
    ) order by pm.assigned_at asc
  ), '[]'::jsonb)
  into v_members
  from projects.project_members pm
  join iam.memberships m on (m.tenant_id, m.id) = (pm.tenant_id, pm.membership_id)
  join iam.identity_refs i on i.user_id = m.user_id
  where pm.tenant_id = p_tenant_id and pm.project_id = p_project_id and pm.status = 'active';

  return v_members;
end;
$$;
alter function rpc_private.list_project_members(uuid, uuid) owner to m2_projects_owner;
--------------------------------------------------------------------------------
-- 6. rpc_private.list_tasks
--------------------------------------------------------------------------------
create or replace function rpc_private.list_tasks(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null,
  p_status text default null
) returns jsonb
language plpgsql security definer stable set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_tasks jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'projects.read') then
    raise exception 'forbidden: caller lacks projects.read permission' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', t.id,
      'tenant_id', t.tenant_id,
      'project_id', t.project_id,
      'site_id', t.site_id,
      'site_name', s.name,
      'task_code', t.task_code,
      'title', t.title,
      'description', t.description,
      'status', t.status,
      'priority', t.priority,
      'progress_percent', t.progress_percent,
      'due_date', t.due_date,
      'assigned_to', t.assigned_to,
      'assigned_email', i.email,
      'created_at', t.created_at,
      'updated_at', t.updated_at
    ) order by
        case t.priority when 'critical' then 1 when 'high' then 2 when 'medium' then 3 else 4 end,
        t.due_date asc nulls last,
        t.created_at desc
  ), '[]'::jsonb)
  into v_tasks
  from projects.tasks t
  left join projects.sites s on (s.tenant_id, s.id) = (t.tenant_id, t.site_id)
  left join iam.memberships m on (m.tenant_id, m.id) = (t.tenant_id, t.assigned_to)
  left join iam.identity_refs i on i.user_id = m.user_id
  where t.tenant_id = p_tenant_id
    and t.project_id = p_project_id
    and (p_site_id is null or t.site_id = p_site_id)
    and (p_status is null or t.status = p_status);

  return v_tasks;
end;
$$;
alter function rpc_private.list_tasks(uuid, uuid, uuid, text) owner to m2_projects_owner;
--------------------------------------------------------------------------------
-- 7. rpc_private.list_daily_progress
--------------------------------------------------------------------------------
create or replace function rpc_private.list_daily_progress(
  p_tenant_id uuid,
  p_project_id uuid,
  p_site_id uuid default null
) returns jsonb
language plpgsql security definer stable set search_path = ''
as $$
declare
  v_user record;
  v_membership_id uuid;
  v_reports jsonb;
begin
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: invalid identity or unverified email' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'not authorized: caller is not an active member of this tenant' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'projects.read') then
    raise exception 'forbidden: caller lacks projects.read permission' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', d.id,
      'tenant_id', d.tenant_id,
      'project_id', d.project_id,
      'site_id', d.site_id,
      'site_name', s.name,
      'report_date', d.report_date,
      'summary', d.summary,
      'work_performed', d.work_performed,
      'weather_condition', d.weather_condition,
      'workers_count', d.workers_count,
      'blockers', d.blockers,
      'status', d.status,
      'submitted_by', d.submitted_by,
      'submitted_by_email', sub_i.email,
      'reviewed_by', d.reviewed_by,
      'reviewed_by_email', rev_i.email,
      'reviewed_at', d.reviewed_at,
      'created_at', d.created_at
    ) order by d.report_date desc, d.created_at desc
  ), '[]'::jsonb)
  into v_reports
  from projects.daily_progress d
  left join projects.sites s on (s.tenant_id, s.id) = (d.tenant_id, d.site_id)
  left join iam.identity_refs sub_i on sub_i.user_id = d.submitted_by
  left join iam.identity_refs rev_i on rev_i.user_id = d.reviewed_by
  where d.tenant_id = p_tenant_id
    and d.project_id = p_project_id
    and (p_site_id is null or d.site_id = p_site_id);

  return v_reports;
end;
$$;
alter function rpc_private.list_daily_progress(uuid, uuid, uuid) owner to m2_projects_owner;
revoke m2_projects_owner from postgres;
