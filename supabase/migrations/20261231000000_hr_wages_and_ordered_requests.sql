-- 1. HR may open, prepare and change wages. The role was described as covering
--    wages, but the database refused it. The rest of the company's money stays closed to HR.
--    Both functions are generated from src/lib/catalog.ts. Besides HR_MANAGER, one line
--    catches up with it: clients no longer read job budgets, which the app already hid.
create or replace function public.app_read_resources(p_role text) returns text[]
language sql immutable set search_path = public, pg_temp as $$
  select case p_role
    when 'OWNER' then array['clients','contacts','leads','estimates','bids','projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders','employees','departments','crews','timesheets','leaveRequests','payRuns','expenses','certifications','training','toolboxTalks','incidents','inspections','ncrs','itps','accounts','journals','budgets','arInvoices','paymentApps','apBills','payments','units','rentalContracts','commissioning']::text[]
    when 'ADMIN' then array['clients','contacts','leads','estimates','bids','projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders','employees','departments','crews','timesheets','leaveRequests','payRuns','expenses','certifications','training','toolboxTalks','incidents','inspections','ncrs','itps','accounts','journals','budgets','arInvoices','paymentApps','apBills','payments','units','rentalContracts','commissioning']::text[]
    when 'PROJECT_MANAGER' then array['clients','contacts','leads','estimates','bids','projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders','timesheets','leaveRequests','toolboxTalks','incidents','inspections','ncrs','itps']::text[]
    when 'SITE_ENGINEER' then array['projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders','departments','crews','timesheets','leaveRequests','certifications','training','toolboxTalks','incidents','inspections','ncrs','itps']::text[]
    when 'FINANCE_MANAGER' then array['clients','contacts','leads','estimates','bids','projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders','employees','departments','crews','timesheets','leaveRequests','payRuns','expenses','certifications','training','accounts','journals','budgets','arInvoices','paymentApps','apBills','payments']::text[]
    when 'ACCOUNTANT' then array['clients','contacts','leads','estimates','bids','projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders','employees','departments','crews','timesheets','leaveRequests','payRuns','expenses','certifications','training','accounts','journals','budgets','arInvoices','paymentApps','apBills','payments']::text[]
    when 'HR_MANAGER' then array['employees','departments','crews','timesheets','leaveRequests','payRuns','certifications','training','toolboxTalks','incidents','inspections','ncrs','itps']::text[]
    when 'PROCUREMENT' then array['clients','contacts','leads','estimates','bids','projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders','accounts','journals','budgets','arInvoices','paymentApps','apBills','payments']::text[]
    when 'SAFETY_OFFICER' then array['projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','departments','crews','timesheets','leaveRequests','certifications','training','toolboxTalks','incidents','inspections','ncrs','itps']::text[]
    when 'PLANT_MANAGER' then array['projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders']::text[]
    when 'ESTIMATOR' then array['clients','contacts','leads','estimates','bids','projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','timesheets']::text[]
    when 'VIEWER' then array['clients','contacts','leads','estimates','bids','projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders','employees','departments','crews','timesheets','leaveRequests','payRuns','expenses','certifications','training','toolboxTalks','incidents','inspections','ncrs','itps','accounts','journals','budgets','arInvoices','paymentApps','apBills','payments','units','rentalContracts','commissioning']::text[]
    when 'CLIENT_EXTERNAL' then array['clients','contacts','projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','inspections','arInvoices','paymentApps','payments','units','commissioning']::text[]
    when 'SUBCONTRACTOR_EXTERNAL' then array['projects','tasks','contracts','rfis','submittals','documents','dailyLogs','meetings','punchLists','purchaseOrders','timesheets','toolboxTalks','incidents']::text[]
    else array[]::text[]
  end;
$$;

create or replace function public.app_write_resources(p_role text) returns text[]
language sql immutable set search_path = public, pg_temp as $$
  select case p_role
    when 'OWNER' then array['clients','contacts','leads','estimates','bids','projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders','employees','departments','crews','timesheets','leaveRequests','payRuns','expenses','certifications','training','toolboxTalks','incidents','inspections','ncrs','itps','accounts','journals','budgets','arInvoices','paymentApps','apBills','payments','units','rentalContracts','commissioning']::text[]
    when 'ADMIN' then array['clients','contacts','leads','estimates','bids','projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders','employees','departments','crews','timesheets','leaveRequests','payRuns','expenses','certifications','training','toolboxTalks','incidents','inspections','ncrs','itps','accounts','journals','budgets','arInvoices','paymentApps','apBills','payments','units','rentalContracts','commissioning']::text[]
    when 'PROJECT_MANAGER' then array['clients','contacts','leads','estimates','bids','projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders','timesheets','leaveRequests','toolboxTalks','incidents','inspections','ncrs','itps']::text[]
    when 'SITE_ENGINEER' then array['projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders','timesheets','toolboxTalks','incidents','inspections','ncrs','itps']::text[]
    when 'FINANCE_MANAGER' then array['clients','contacts','leads','estimates','bids','projects','tasks','contracts','changeOrders','rfis','submittals','documents','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders','employees','departments','crews','timesheets','leaveRequests','payRuns','expenses','certifications','training','accounts','journals','budgets','arInvoices','paymentApps','apBills','payments']::text[]
    when 'ACCOUNTANT' then array['clients','contacts','leads','estimates','bids','tasks','changeOrders','rfis','submittals','documents','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders','departments','crews','timesheets','leaveRequests','payRuns','expenses','certifications','training','accounts','journals','budgets','arInvoices','paymentApps','apBills','payments']::text[]
    when 'HR_MANAGER' then array['employees','departments','crews','timesheets','leaveRequests','payRuns','certifications','training','toolboxTalks','incidents','inspections','ncrs','itps']::text[]
    when 'PROCUREMENT' then array['clients','contacts','leads','estimates','bids','projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders']::text[]
    when 'SAFETY_OFFICER' then array['projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','timesheets','toolboxTalks','incidents','inspections','ncrs','itps']::text[]
    when 'PLANT_MANAGER' then array['projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','vendors','subcontractors','requisitions','purchaseOrders','goodsReceipts','inventory','warehouses','equipment','workOrders']::text[]
    when 'ESTIMATOR' then array['clients','contacts','leads','estimates','bids','projects','tasks','contracts','changeOrders','rfis','submittals','documents','dailyLogs','meetings','punchLists','permits','timesheets']::text[]
    when 'VIEWER' then array[]::text[]
    when 'CLIENT_EXTERNAL' then array[]::text[]
    when 'SUBCONTRACTOR_EXTERNAL' then array[]::text[]
    else array[]::text[]
  end;
$$;

-- 2. A material request moves to "Ordered" once an order for it is approved, and
--    back to "Approved" if that order is cancelled, sent back or deleted.
--    No existing record is changed by this file. To undo: drop the three triggers
--    and the two functions below.
create or replace function public.app_link_request(p_org uuid, p_request text, p_undo boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.records%rowtype; placed boolean; s text;
begin
  select * into r from public.records where organization_id = p_org and resource = 'requisitions' and id = p_request and deleted_at is null for update;
  if r.id is null or upper(coalesce(r.status, '')) not in ('APPROVED','ORDERED') then return; end if;
  select exists (select 1 from public.records o where o.organization_id = p_org and o.resource = 'purchaseOrders' and o.deleted_at is null
    and o.data->>'requisitionId' = p_request and upper(coalesce(o.status, '')) in ('APPROVED','PARTIALLY_RECEIVED','RECEIVED')) into placed;
  -- A request marked Ordered by hand, with no order here, is left alone.
  s := case when placed then 'ORDERED' when p_undo then 'APPROVED' else r.status end;
  if s = r.status then return; end if;
  update public.records set status = s, data = r.data || jsonb_build_object('status', s) where organization_id = p_org and id = r.id;
  perform public.app_log_activity(p_org, null, 'UPDATE', 'requisitions', format('%s (%s) is now %s', r.title, coalesce(r.number, ''),
    case s when 'ORDERED' then 'ordered, from its order to the supplier' else 'approved again, because its order was withdrawn' end));
end $$;

create or replace function public.app_link_requests()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare was text; now_for text; org uuid;
begin
  if tg_op <> 'INSERT' and old.resource = 'purchaseOrders' and old.deleted_at is null and upper(coalesce(old.status, '')) in ('APPROVED','PARTIALLY_RECEIVED','RECEIVED') then
    was := nullif(old.data->>'requisitionId', '');
  end if;
  if tg_op = 'DELETE' then
    if was is not null then perform public.app_link_request(old.organization_id, was, true); end if;
    return null;
  end if;
  org := new.organization_id;
  if new.resource = 'requisitions' then
    -- Approved after its order was already placed.
    if upper(coalesce(new.status, '')) = 'APPROVED' and new.status is distinct from old.status then perform public.app_link_request(org, new.id, false); end if;
    return null;
  end if;
  if new.deleted_at is null and upper(coalesce(new.status, '')) in ('APPROVED','PARTIALLY_RECEIVED','RECEIVED') then
    now_for := nullif(new.data->>'requisitionId', '');
  end if;
  if was is not distinct from now_for then return null; end if;
  if was is not null then perform public.app_link_request(org, was, true); end if;
  if now_for is not null then perform public.app_link_request(org, now_for, false); end if;
  return null;
end $$;
revoke all on function public.app_link_request(uuid, text, boolean), public.app_link_requests() from public, anon, authenticated;

drop trigger if exists records_link_request_insert on public.records;
create trigger records_link_request_insert after insert on public.records for each row
when (new.resource = 'purchaseOrders') execute function public.app_link_requests();
drop trigger if exists records_link_request_update on public.records;
create trigger records_link_request_update after update on public.records for each row
when (new.resource in ('purchaseOrders','requisitions')) execute function public.app_link_requests();
drop trigger if exists records_link_request_delete on public.records;
create trigger records_link_request_delete after delete on public.records for each row
when (old.resource = 'purchaseOrders') execute function public.app_link_requests();
