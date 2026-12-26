-- 1. Only the wallet functions (which run as the owner) and the server key may
--    copy a wallet balance onto a client or a job. Before this, anyone holding
--    the public key could call these two directly and change the shown figures.
revoke all on function public.app_mirror_client_balance(uuid, text, bigint), public.app_mirror_project(uuid, text)
  from public, anon, authenticated;
grant execute on function public.app_mirror_client_balance(uuid, text, bigint), public.app_mirror_project(uuid, text)
  to service_role;

-- 2. A supplier's invoice number can be used on one live bill only. Drafts may
--    repeat it, so nothing typed is lost, but a repeat cannot be issued. Bills
--    that were already issued twice stay as they are until they are changed.
create or replace function public.app_bill_number(p_value text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select upper(regexp_replace(coalesce(p_value, ''), '\s', '', 'g'))
$$;

/* Who a bill is from: the supplier picked on the bill, else the order's supplier, and the name either way. */
create or replace function public.app_bill_supplier(p_org uuid, p_data jsonb, out supplier_id text, out supplier_name text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  supplier_id := nullif(btrim(p_data->>'vendorId'), '');
  if supplier_id is null and nullif(p_data->>'purchaseOrderId', '') is not null then
    select nullif(btrim(r.data->>'vendorId'), '') into supplier_id from public.records r
     where r.organization_id = p_org and r.resource = 'purchaseOrders' and r.id = p_data->>'purchaseOrderId';
  end if;
  if supplier_id is not null then
    select r.title into supplier_name from public.records r
     where r.organization_id = p_org and r.resource = 'vendors' and r.id = supplier_id;
  end if;
  supplier_name := nullif(lower(btrim(coalesce(supplier_name, p_data->>'supplierName', ''))), '');
end $$;

create or replace function public.app_stop_duplicate_bill()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare inv text; mine record; other record; theirs record;
begin
  if new.resource <> 'apBills' or new.deleted_at is not null or upper(coalesce(new.status, '')) in ('', 'DRAFT', 'VOID') then return new; end if;
  inv := public.app_bill_number(new.data->>'vendorInvoiceNo');
  if inv = '' then return new; end if;
  -- Paying or correcting a bill that is already live is not a new entry.
  if tg_op = 'UPDATE' and old.deleted_at is null and upper(coalesce(old.status, '')) not in ('', 'DRAFT', 'VOID')
     and public.app_bill_number(old.data->>'vendorInvoiceNo') = inv
     and old.data->>'vendorId' is not distinct from new.data->>'vendorId'
     and old.data->>'supplierName' is not distinct from new.data->>'supplierName'
     and old.data->>'purchaseOrderId' is not distinct from new.data->>'purchaseOrderId' then return new; end if;
  -- Two people issuing the same bill at once are taken one after the other.
  perform pg_advisory_xact_lock(hashtextextended('bill:' || new.organization_id::text || ':' || inv, 0));
  mine := public.app_bill_supplier(new.organization_id, new.data);
  for other in
    select r.number, r.data from public.records r
     where r.organization_id = new.organization_id and r.resource = 'apBills' and r.id <> new.id and r.deleted_at is null
       and upper(coalesce(r.status, '')) not in ('', 'DRAFT', 'VOID') and public.app_bill_number(r.data->>'vendorInvoiceNo') = inv
     order by r.created_at
  loop
    theirs := public.app_bill_supplier(new.organization_id, other.data);
    if mine.supplier_id = theirs.supplier_id or mine.supplier_name = theirs.supplier_name then
      raise exception 'This supplier invoice number is already on bill %. Open that bill instead, or correct the number.', other.number using errcode = 'P0001';
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists records_stop_duplicate_bill on public.records;
create trigger records_stop_duplicate_bill before insert or update on public.records
  for each row when (new.resource = 'apBills') execute function public.app_stop_duplicate_bill();
revoke all on function public.app_bill_number(text), public.app_bill_supplier(uuid, jsonb), public.app_stop_duplicate_bill()
  from public, anon, authenticated;
