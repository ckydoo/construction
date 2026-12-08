-- Disabled-by-default checkout fencing. Do not apply/deploy independently of
-- a coordinated reconciliation and operations rollout. A fence is never
-- automatically expired or released on timeout, HTTP error or a local cancel.
create table public.billing_checkout_guards (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  invoice_id uuid not null references public.billing_invoices(id) on delete restrict,
  gateway text not null check (gateway in ('paynow','dpo','mock','dodo')),
  state text not null check (state in ('opening','open','unknown','resolved')),
  version integer not null default 0,
  resolution text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index billing_checkout_guards_one_unresolved_per_org on public.billing_checkout_guards(organization_id) where state<>'resolved';
alter table public.billing_checkout_guards enable row level security;
revoke all on public.billing_checkout_guards from public,anon,authenticated;
grant select on public.billing_checkout_guards to service_role;

create function public.reserve_billing_checkout(p_id uuid,p_org uuid,p_invoice uuid,p_gateway text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare s public.billing_subscriptions%rowtype; i public.billing_invoices%rowtype;
begin
 if p_id is null or p_org is null or p_invoice is null or p_gateway is null or p_gateway not in ('paynow','dpo','mock','dodo') then raise exception 'invalid reservation'; end if;
 select * into s from public.billing_subscriptions where organization_id=p_org for update;
 if not found then raise exception 'subscription not found'; end if;
 select * into i from public.billing_invoices where id=p_invoice and organization_id=p_org for update;
 if not found or i.status<>'pending' or i.gateway<>p_gateway or i.currency<>'USD' then raise exception 'invoice is not available'; end if;
 -- A previously-created checkout may remain payable even when locally cancelled
 -- or failed. Do not guess whether it has expired or the provider revoked it.
 if exists(select 1 from public.billing_invoices x where x.organization_id=p_org
   and x.period_start<i.period_end and x.period_end>i.period_start
   and (x.hosted_url is not null or x.poll_url is not null or x.gateway_reference is not null
        or x.metadata#>>'{dpo,transactionToken}' is not null)) then raise exception 'existing checkout requires reconciliation'; end if;
 if s.dpo_subscription_token is not null then raise exception 'existing recurring mandate requires reconciliation'; end if;
 if exists(select 1 from public.dodo_checkout_attempts a where a.organization_id=p_org and a.environment='live' and a.state<>'closed') then
   raise exception 'existing Dodo attempt requires reconciliation';
 end if;
 insert into public.billing_checkout_guards(id,organization_id,invoice_id,gateway,state) values(p_id,p_org,p_invoice,p_gateway,'opening');
end $$;

-- Opening failure is ambiguous. A stale worker cannot overwrite a newer state.
create function public.mark_billing_checkout(p_id uuid,p_version integer,p_state text)
returns integer language plpgsql security definer set search_path=pg_catalog,public as $$
declare v integer;
begin
 if p_id is null or p_version is null or p_state not in ('open','unknown') then raise exception 'invalid checkout transition'; end if;
 update public.billing_checkout_guards set state=p_state,version=version+1,updated_at=now()
  where id=p_id and version=p_version and state='opening' returning version into v;
 if not found then raise exception 'stale checkout transition'; end if;
 return v;
end $$;
-- No general release RPC is supplied yet: trusted provider-specific proof and
-- support reconciliation must exist before a held checkout can be released.
revoke all on function public.reserve_billing_checkout(uuid,uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.mark_billing_checkout(uuid,integer,text) from public,anon,authenticated;
grant execute on function public.reserve_billing_checkout(uuid,uuid,uuid,text) to service_role;
grant execute on function public.mark_billing_checkout(uuid,integer,text) to service_role;
