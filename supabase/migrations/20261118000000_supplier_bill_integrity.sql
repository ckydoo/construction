-- No automatic supplier or monetary backfill. Existing rows remain readable;
-- their next business edit must supply missing identity/payment information.
create or replace function public.app_validate_supplier_bill()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
  total_value numeric;
  paid_value numeric;
  ref_key text;
  ref_resource text;
  target public.records%rowtype;
begin
  if new.resource <> 'apBills' or new.deleted_at is not null then return new; end if;
  if nullif(btrim(new.data->>'vendorId'),'') is null and nullif(btrim(new.data->>'supplierName'),'') is null then
    raise exception 'Select a supplier or enter a supplier name.' using errcode='23514';
  end if;
  total_value := coalesce(nullif(new.data->>'total',''),'0')::numeric;
  paid_value := coalesce(nullif(new.data->>'amountPaid',''),'0')::numeric;
  if total_value::text in ('NaN','Infinity','-Infinity') or paid_value::text in ('NaN','Infinity','-Infinity') or total_value < 0 or paid_value < 0 or paid_value > total_value then
    raise exception 'Bill paid amount must be between zero and its non-negative total.' using errcode='23514';
  end if;
  if (new.status='PAID' and paid_value<>total_value)
     or (new.status='PARTIALLY_PAID' and not (paid_value>0 and paid_value<total_value))
     or (new.status in ('DRAFT','ISSUED','OVERDUE') and paid_value>0) then
    raise exception 'Bill status and paid amount do not agree.' using errcode='23514';
  end if;
  foreach ref_key in array array['vendorId','purchaseOrderId','goodsReceiptId'] loop
    if nullif(btrim(new.data->>ref_key),'') is null then continue; end if;
    ref_resource := case ref_key when 'vendorId' then 'vendors' when 'purchaseOrderId' then 'purchaseOrders' else 'goodsReceipts' end;
    -- Invoker rights: do not bypass the caller's existing RLS permissions.
    select * into target from public.records where organization_id=new.organization_id
      and resource=ref_resource and id=new.data->>ref_key and deleted_at is null;
    if not found then
      raise exception 'Bill reference must identify an accessible record in this workspace.' using errcode='23514';
    end if;
    if ref_key<>'vendorId' then
      if new.project_id is not null and target.project_id is not null and new.project_id<>target.project_id then
        raise exception 'Bill and procurement reference must belong to the same job.' using errcode='23514';
      end if;
      if nullif(new.data->>'vendorId','') is not null and nullif(target.data->>'vendorId','') is not null and new.data->>'vendorId'<>target.data->>'vendorId' then
        raise exception 'Bill and procurement reference must use the same supplier.' using errcode='23514';
      end if;
      if ref_key='goodsReceiptId' and nullif(new.data->>'purchaseOrderId','') is not null and nullif(target.data->>'purchaseOrderId','') is not null and new.data->>'purchaseOrderId'<>target.data->>'purchaseOrderId' then
        raise exception 'Delivery note must match the bill purchase order.' using errcode='23514';
      end if;
    end if;
  end loop;
  return new;
end;
$$;
drop trigger if exists records_supplier_bill_integrity on public.records;
create trigger records_supplier_bill_integrity before insert or update on public.records
for each row execute function public.app_validate_supplier_bill();
