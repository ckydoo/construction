-- Client and subcontractor logins: keep drafts, budgets, money paid out and
-- other parties' agreements private in the database as well as in the app.
-- No table or data changes. To undo, re-run the app_visible_record definition
-- from the previous migration that created it.
CREATE OR REPLACE FUNCTION public.app_visible_record(p_org uuid, p_resource text, p_id text, p_project_id text, p_data jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  r text; e text; emp text; pids text[]; d jsonb;
begin
  if p_org is null or p_id is null then return false; end if;
  r := public.app_role(p_org);
  if r is null then return false; end if;
  if public.app_full_access(r) then return true; end if;
  e := public.app_entity(p_org);
  d := coalesce(p_data, '{}'::jsonb);

  -- Outside logins never see unfinished work or the builder's own budgets,
  -- payments out and agreements, even on their own job. Mirrors src/lib/portal.ts.
  if r in ('CLIENT_EXTERNAL','SUBCONTRACTOR_EXTERNAL') then
    if p_resource = 'budgets' or upper(coalesce(d->>'status','')) = 'DRAFT' then return false; end if;
  end if;
  if r = 'CLIENT_EXTERNAL' then
    if p_resource = 'payments' and upper(coalesce(d->>'direction','')) <> 'RECEIPT' then return false; end if;
    if p_resource = 'contracts' and (coalesce(d->>'counterparty','') <> ''
      or upper(coalesce(d->>'kind','')) in ('SUBCONTRACT','SUPPLY AGREEMENT')) then return false; end if;
  end if;
  if r = 'SUBCONTRACTOR_EXTERNAL' and p_resource in ('contracts','purchaseOrders','timesheets')
    and not (e is not null and e in (coalesce(d->>'counterparty',''),coalesce(d->>'submittedBy',''),coalesce(d->>'subcontractorId','')))
    then return false; end if;

  if r = 'CLIENT_EXTERNAL' then
    if e is null then return false; end if;
    if p_resource = 'clients' then return p_id = e; end if;
    if p_resource = 'contacts' then return d->>'clientId' = e; end if;
    select coalesce(array_remove(array_agg(id), null), array[]::text[]) into pids
      from public.records
      where organization_id = p_org and resource = 'projects' and deleted_at is null
        and data->>'clientId' = e;
    if p_resource = 'projects' then return p_id = any(pids); end if;
    if d->>'clientId' = e then return true; end if;
    if p_project_id is not null and p_project_id = any(pids) then return true; end if;
    return false;
  end if;

  if r = 'SUBCONTRACTOR_EXTERNAL' then
    if e is null then return false; end if;
    if p_resource = 'subcontractors' then return p_id = e; end if;
    select coalesce(array_remove(array_agg(project_id), null), array[]::text[]) into pids
      from public.records
      where organization_id = p_org and resource in ('contracts','submittals') and deleted_at is null
        and (data->>'counterparty' = e or data->>'submittedBy' = e or data->>'subcontractorId' = e);
    if p_resource = 'projects' then return p_id = any(pids); end if;
    if d->>'counterparty' = e or d->>'submittedBy' = e or d->>'subcontractorId' = e then return true; end if;
    if p_project_id is not null and p_project_id = any(pids) then return true; end if;
    return false;
  end if;

  -- Internal staff
  emp := public.app_employee(p_org);
  if p_resource = any(public.app_staff_shared_resources()) then return true; end if;
  if p_resource = any(public.app_staff_departments(r)) then return true; end if;
  if p_resource = 'employees' and emp is not null and p_id = emp then return true; end if;
  -- A manager may create a new job they will run; it becomes visible as soon
  -- as it is saved because app_staff_project_ids reads the manager field.
  if p_resource = 'projects' and emp is not null and d->>'manager' = emp then return true; end if;
  pids := public.app_staff_project_ids(p_org);
  if p_resource = 'projects' then return p_id = any(pids); end if;
  if p_project_id is not null and p_project_id = any(pids) then return true; end if;
  return false;
end;
$function$;
