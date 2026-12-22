-- Deliveries update stock and the order; supplier payments update the bill.
--
-- record_effects remembers how much each delivery or payment has already added
-- to its stock item or bill. Every change posts only the difference between
-- what it should have added and what it has, so saving twice adds nothing, and
-- correcting, deleting or restoring the source record undoes or redoes exactly
-- its own part. Everything happens in the same transaction as the save.
--
-- No existing record is changed by this file. To undo: drop the four triggers
-- below, the app_link_* functions, then the table.

create table if not exists public.record_effects (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('STOCK','BILL')),
  source_id text not null,
  target_id text not null,
  amount numeric not null check (amount > 0),
  updated_at timestamptz not null default now(),
  primary key (organization_id, kind, source_id, target_id)
);
create index if not exists record_effects_target_idx on public.record_effects (organization_id, kind, target_id);
alter table public.record_effects enable row level security;
revoke all on public.record_effects from public, anon, authenticated;
-- For the backup script. No client policies: only the functions below write here.
grant select, insert on public.record_effects to service_role;

-- A number typed into a record, or 0. Never fails on old free text.
create or replace function public.app_link_num(p text)
returns numeric language sql immutable set search_path = public, pg_temp as $$
  select case when p ~ '^\s*-?[0-9]{1,15}(\.[0-9]+)?([eE][-+]?[0-9]{1,2})?\s*$' then p::numeric else 0 end
$$;

create or replace function public.app_link_items(p_data jsonb)
returns setof jsonb language sql immutable set search_path = public, pg_temp as $$
  select value from jsonb_array_elements(case when jsonb_typeof(p_data->'items') = 'array' then p_data->'items' else '[]'::jsonb end)
  where jsonb_typeof(value) = 'object'
$$;

create or replace function public.app_link_name(p text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select lower(btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')))
$$;

-- Goods have arrived: not a draft, not in dispute, not deleted.
create or replace function public.app_link_delivered(p public.records)
returns boolean language sql immutable set search_path = public, pg_temp as $$
  select p.resource = 'goodsReceipts' and p.deleted_at is null and upper(coalesce(p.status, '')) in ('RECEIVED','PARTIAL','ACCEPTED')
$$;

-- Money has left: a cleared payment out, matched to a bill, not deleted.
create or replace function public.app_link_paid(p public.records)
returns boolean language sql immutable set search_path = public, pg_temp as $$
  select p.resource = 'payments' and p.deleted_at is null and upper(coalesce(p.status, '')) in ('CLEARED','RECONCILED')
    and upper(coalesce(p.data->>'direction', '')) = 'PAYMENT' and nullif(p.data->>'apBillId', '') is not null
$$;

create or replace function public.app_link_stock(p public.records)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare w record; item public.records%rowtype; qty numeric; cost numeric; s text;
begin
  if public.app_link_delivered(p) and exists (
    select 1 from public.app_link_items(p.data) i where nullif(i->>'stockItemId', '') is not null and public.app_link_num(i->>'qty') < 0
  ) then raise exception 'Delivered quantities cannot be negative.'; end if;
  -- Fixed order, so two deliveries of the same items cannot block each other.
  for w in
    with want as (
      select i->>'stockItemId' as id, sum(public.app_link_num(i->>'qty')) as qty
      from public.app_link_items(p.data) i
      where public.app_link_delivered(p) and nullif(i->>'stockItemId', '') is not null group by 1
    ), have as (
      select target_id as id, amount as qty from public.record_effects
      where organization_id = p.organization_id and kind = 'STOCK' and source_id = p.id
    )
    select id, coalesce(want.qty, 0) as want, coalesce(have.qty, 0) as have
    from want full join have using (id)
    where coalesce(want.qty, 0) <> coalesce(have.qty, 0) order by id
  loop
    select * into item from public.records where organization_id = p.organization_id and resource = 'inventory' and id = w.id for update;
    if w.want > w.have and (item.id is null or item.deleted_at is not null) then
      raise exception 'A stock item on this delivery no longer exists. Choose another one.';
    end if;
    if w.want > 0 then
      insert into public.record_effects (organization_id, kind, source_id, target_id, amount)
      values (p.organization_id, 'STOCK', p.id, w.id, w.want)
      on conflict (organization_id, kind, source_id, target_id) do update set amount = excluded.amount, updated_at = now();
    else
      delete from public.record_effects where organization_id = p.organization_id and kind = 'STOCK' and source_id = p.id and target_id = w.id;
    end if;
    if item.id is null then continue; end if;
    qty := public.app_link_num(item.data->>'quantityOnHand') + w.want - w.have;
    cost := public.app_link_num(item.data->>'unitCost');
    s := case when item.status = 'DISCONTINUED' then item.status when qty <= 0 then 'OUT_OF_STOCK'
      when qty <= public.app_link_num(item.data->>'reorderLevel') then 'LOW' else 'IN_STOCK' end;
    update public.records set status = s, data = item.data || jsonb_build_object('quantityOnHand', qty, 'status', s)
      || case when cost > 0 then jsonb_build_object('stockValue', round(qty * cost, 2)) else '{}'::jsonb end
    where organization_id = p.organization_id and id = item.id;
    perform public.app_log_activity(p.organization_id, null, 'UPDATE', 'inventory', format('%s: %s%s from delivery %s, now %s',
      item.title, case when w.want > w.have then '+' else '' end, trim_scale(w.want - w.have), coalesce(p.number, ''), trim_scale(qty)));
  end loop;
end $$;

-- Order status from its deliveries. Quantities decide when both sides list the
-- same items by name; otherwise the delivery's own status decides.
create or replace function public.app_link_order(p_org uuid, p_order text, p_undo boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.records%rowtype; n int; whole boolean; listed boolean; complete boolean; s text;
begin
  select * into o from public.records where organization_id = p_org and resource = 'purchaseOrders' and id = p_order and deleted_at is null for update;
  -- An order that is not approved stays as it is; approving it runs this again.
  if o.id is null or upper(coalesce(o.status, '')) not in ('APPROVED','PARTIALLY_RECEIVED','RECEIVED') then return; end if;
  select count(*), coalesce(bool_or(upper(d.status) in ('RECEIVED','ACCEPTED')), false),
         coalesce(bool_and(exists (select 1 from public.app_link_items(d.data))), false)
    into n, whole, listed
  from public.records d where d.organization_id = p_org and d.resource = 'goodsReceipts'
    and d.data->>'purchaseOrderId' = p_order and public.app_link_delivered(d);
  if n = 0 then
    if not p_undo then return; end if;
    s := 'APPROVED';
  else
    if listed then
      with ordered as (
        select public.app_link_name(i->>'description') as name, sum(public.app_link_num(i->>'qty')) as qty
        from public.app_link_items(o.data) i group by 1
      ), arrived as (
        select public.app_link_name(i->>'description') as name, sum(public.app_link_num(i->>'qty')) as qty
        from public.records d cross join lateral public.app_link_items(d.data) i
        where d.organization_id = p_org and d.resource = 'goodsReceipts'
          and d.data->>'purchaseOrderId' = p_order and public.app_link_delivered(d) group by 1
      )
      select case when not exists (select 1 from ordered where qty > 0)
                    or exists (select 1 from arrived where name not in (select name from ordered)) then null
                  else not exists (select 1 from ordered left join arrived using (name) where ordered.qty > coalesce(arrived.qty, 0)) end
        into complete;
    end if;
    s := case when coalesce(complete, whole) then 'RECEIVED' else 'PARTIALLY_RECEIVED' end;
  end if;
  if s = o.status then return; end if;
  update public.records set status = s, data = o.data || jsonb_build_object('status', s) where organization_id = p_org and id = p_order;
  perform public.app_log_activity(p_org, null, 'UPDATE', 'purchaseOrders', format('%s (%s) is now %s, from its deliveries',
    o.title, coalesce(o.number, ''), case s when 'RECEIVED' then 'fully received' when 'PARTIALLY_RECEIVED' then 'partly received' else 'approved, nothing received' end));
end $$;

create or replace function public.app_link_bill(p public.records)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare w record; b public.records%rowtype; paid numeric; total numeric; s text;
begin
  if public.app_link_paid(p) and public.app_link_num(p.data->>'amount') <= 0 then
    raise exception 'Enter the amount paid to the supplier.';
  end if;
  for w in
    with want as (
      select p.data->>'apBillId' as id, round(public.app_link_num(p.data->>'amount'), 2) as amount where public.app_link_paid(p)
    ), have as (
      select target_id as id, amount from public.record_effects
      where organization_id = p.organization_id and kind = 'BILL' and source_id = p.id
    )
    select id, coalesce(want.amount, 0) as want, coalesce(have.amount, 0) as have from want full join have using (id) order by id
  loop
    select * into b from public.records where organization_id = p.organization_id and resource = 'apBills' and id = w.id for update;
    if w.want > 0 then
      if b.id is null or b.deleted_at is not null then raise exception 'This supplier bill no longer exists. Choose another one.'; end if;
      if upper(coalesce(nullif(b.data->>'currency', ''), 'USD')) <> upper(coalesce(nullif(p.data->>'currency', ''), 'USD')) then
        raise exception 'The payment and the supplier bill must be in the same currency.';
      end if;
      if nullif(p.data->>'vendorId', '') is not null and nullif(b.data->>'vendorId', '') is not null and p.data->>'vendorId' <> b.data->>'vendorId' then
        raise exception 'This bill is from another supplier.';
      end if;
    end if;
    if w.want = w.have or b.id is null then continue; end if;
    if w.want > w.have and upper(coalesce(b.status, '')) in ('DRAFT','VOID') then
      raise exception 'Only an issued supplier bill can be paid. Issue the bill first.';
    end if;
    total := round(public.app_link_num(b.data->>'total'), 2);
    paid := round(public.app_link_num(b.data->>'amountPaid') + w.want - w.have, 2);
    if w.want > w.have and paid > total then
      raise exception 'This payment is more than what is still owed on the bill (%).', to_char(greatest(total - paid + w.want, 0), 'FM999,999,999,990.00');
    end if;
    paid := greatest(paid, 0);
    if w.want > 0 then
      insert into public.record_effects (organization_id, kind, source_id, target_id, amount)
      values (p.organization_id, 'BILL', p.id, w.id, w.want)
      on conflict (organization_id, kind, source_id, target_id) do update set amount = excluded.amount, updated_at = now();
    else
      delete from public.record_effects where organization_id = p.organization_id and kind = 'BILL' and source_id = p.id and target_id = w.id;
    end if;
    s := case when paid = 0 then case when b.data->>'dueDate' ~ '^\d{4}-\d{2}-\d{2}$' and b.data->>'dueDate' < current_date::text then 'OVERDUE' else 'ISSUED' end
      when paid >= total then 'PAID' else 'PARTIALLY_PAID' end;
    update public.records set status = s, data = b.data || jsonb_build_object('amountPaid', paid, 'status', s)
    where organization_id = p.organization_id and id = b.id;
    perform public.app_log_activity(p.organization_id, null, 'UPDATE', 'apBills', format('%s (%s): %s paid of %s, from payment %s',
      b.title, coalesce(b.number, ''), to_char(paid, 'FM999,999,999,990.00'), to_char(total, 'FM999,999,999,990.00'), coalesce(p.number, '')));
  end loop;
end $$;

create or replace function public.app_link_records()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare was boolean := false; o text;
begin
  if tg_op = 'DELETE' then
    delete from public.record_effects where organization_id = old.organization_id and (source_id = old.id or target_id = old.id);
    return null;
  end if;
  if tg_op = 'UPDATE' and new.data is not distinct from old.data and new.status is not distinct from old.status
     and new.deleted_at is not distinct from old.deleted_at then return null; end if;
  if new.resource = 'goodsReceipts' then
    if tg_op = 'UPDATE' then was := public.app_link_delivered(old); end if;
    if not was and not public.app_link_delivered(new) then return null; end if;
    perform public.app_link_stock(new);
    if tg_op = 'UPDATE' and was = public.app_link_delivered(new) and new.status is not distinct from old.status
       and new.data->'items' is not distinct from old.data->'items'
       and new.data->'purchaseOrderId' is not distinct from old.data->'purchaseOrderId' then return null; end if;
    for o in select distinct x from (values (new.data->>'purchaseOrderId'), (case when was then old.data->>'purchaseOrderId' end)) v(x)
      where nullif(x, '') is not null order by x
    loop perform public.app_link_order(new.organization_id, o, was); end loop;
  elsif new.resource = 'payments' then
    if public.app_link_paid(new) or (tg_op = 'UPDATE' and public.app_link_paid(old)) then perform public.app_link_bill(new); end if;
  elsif new.resource = 'purchaseOrders' and tg_op = 'UPDATE' then
    if (upper(coalesce(old.status, '')) in ('DRAFT','PENDING_APPROVAL') and new.status is distinct from old.status)
       or new.data->'items' is distinct from old.data->'items' then
      perform public.app_link_order(new.organization_id, new.id, false);
    end if;
  end if;
  return null;
end $$;

-- What linked payments have paid cannot be typed over, and a paid bill cannot disappear.
create or replace function public.app_link_guard_bill()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare linked numeric;
begin
  select coalesce(sum(amount), 0) into linked from public.record_effects
  where organization_id = old.organization_id and kind = 'BILL' and target_id = old.id;
  if linked = 0 then return new; end if;
  if new.deleted_at is not null or upper(coalesce(new.status, '')) in ('DRAFT','VOID') then
    raise exception 'This bill has supplier payments. Reverse or delete those payments first.';
  end if;
  if public.app_link_num(new.data->>'amountPaid') < linked then
    raise exception 'Supplier payments of % are recorded on this bill. Correct the payments instead.', to_char(linked, 'FM999,999,999,990.00');
  end if;
  if upper(coalesce(nullif(new.data->>'currency', ''), 'USD')) <> upper(coalesce(nullif(old.data->>'currency', ''), 'USD')) then
    raise exception 'This bill has supplier payments, so its currency cannot change.';
  end if;
  return new;
end $$;

revoke all on function public.app_link_num(text), public.app_link_items(jsonb), public.app_link_name(text),
  public.app_link_delivered(public.records), public.app_link_paid(public.records), public.app_link_stock(public.records),
  public.app_link_order(uuid, text, boolean), public.app_link_bill(public.records), public.app_link_records(),
  public.app_link_guard_bill() from public, anon, authenticated;

-- Separate triggers, so other registers never pay for this.
drop trigger if exists records_link_insert on public.records;
create trigger records_link_insert after insert on public.records for each row
when (new.resource in ('goodsReceipts','payments')) execute function public.app_link_records();
drop trigger if exists records_link_update on public.records;
create trigger records_link_update after update on public.records for each row
when (new.resource in ('goodsReceipts','payments','purchaseOrders')) execute function public.app_link_records();
drop trigger if exists records_link_delete on public.records;
create trigger records_link_delete after delete on public.records for each row
when (old.resource in ('goodsReceipts','payments','inventory','apBills')) execute function public.app_link_records();
drop trigger if exists records_link_guard_bill on public.records;
create trigger records_link_guard_bill before update on public.records for each row
when (old.resource = 'apBills') execute function public.app_link_guard_bill();
