-- Additive, disabled-by-default Dodo billing preparation. Do not apply or
-- enable until checkout fencing, legacy rail reconciliation and live activation
-- have been reviewed. A settlement transaction cannot prevent external charges.
alter table public.billing_subscriptions drop constraint billing_subscriptions_gateway_check;
alter table public.billing_subscriptions add constraint billing_subscriptions_gateway_check
  check (gateway in ('none','stripe','paynow','dpo','mock','dodo'));
alter table public.billing_invoices drop constraint billing_invoices_gateway_check;
alter table public.billing_invoices add constraint billing_invoices_gateway_check
  check (gateway in ('stripe','paynow','dpo','mock','dodo'));

-- Period authorization is written before checkout or renewal and never inferred
-- from an unsigned browser redirect. A provider period must match exactly.
create table public.dodo_billing_periods (
  attempt_id uuid not null references public.dodo_checkout_attempts(id) on delete restrict,
  invoice_id uuid not null unique references public.billing_invoices(id) on delete restrict,
  period_start timestamptz not null,
  period_end timestamptz not null check (period_end > period_start),
  created_at timestamptz not null default now(),
  primary key(attempt_id,period_start),
  unique(attempt_id,period_start,period_end)
);
alter table public.dodo_billing_periods enable row level security;
revoke all on public.dodo_billing_periods from public,anon,authenticated;
grant select,insert on public.dodo_billing_periods to service_role;

-- The caller MUST independently authenticate and fetch the payment and
-- subscription from Dodo, including amount, product, metadata and period.
-- All real gateway settlement functions must lock subscription then invoice.
create function public.settle_verified_dodo_payment(
  p_org uuid, p_attempt uuid, p_payment text, p_subscription text, p_product text,
  p_plan text, p_start timestamptz, p_end timestamptz, p_total integer, p_tax integer
) returns text language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  s public.billing_subscriptions%rowtype;
  a public.dodo_checkout_attempts%rowtype;
  i public.billing_invoices%rowtype;
  c public.dodo_payment_claims%rowtype;
  mapped_invoice uuid;
  base integer;
  preserve_trial boolean;
  v_now timestamptz := now();
begin
  if p_org is null or p_attempt is null or p_payment is null or p_payment !~ '^pay_[A-Za-z0-9_-]{1,190}$'
     or p_subscription is null or p_subscription !~ '^sub_[A-Za-z0-9_-]{1,190}$'
     or p_product is null or p_product !~ '^pdt_[A-Za-z0-9_-]{1,190}$'
     or p_start is null or p_end is null or p_end<=p_start or p_total is null or p_tax is null
     or p_tax<0 or p_total<=p_tax or p_plan is null or p_plan not in ('STARTER','PRO','ENTERPRISE') then
    raise exception 'invalid Dodo settlement';
  end if;
  select * into s from public.billing_subscriptions where organization_id=p_org for update;
  if not found then raise exception 'subscription not found'; end if;
  select * into a from public.dodo_checkout_attempts where id=p_attempt and organization_id=p_org and environment='live' for update;
  if not found then raise exception 'live Dodo attempt not found'; end if;
  select invoice_id into mapped_invoice from public.dodo_billing_periods
    where attempt_id=p_attempt and period_start=p_start and period_end=p_end;
  if not found then raise exception 'Dodo period is not authorized'; end if;
  select * into i from public.billing_invoices where id=mapped_invoice and organization_id=p_org for update;
  if not found then raise exception 'mapped invoice not found'; end if;
  select * into c from public.dodo_payment_claims where environment='live' and payment_id=p_payment;
  if found then
    if c.attempt_id=p_attempt and c.invoice_id=i.id and i.status='paid' and i.gateway_reference=p_payment
      and a.subscription_id=p_subscription and a.product_id=p_product and a.plan_id=p_plan
      and i.period_start=p_start and i.period_end=p_end and i.amount_usd*100=p_total-p_tax
      and i.metadata->>'dodoGrossMinor'=p_total::text and i.metadata->>'dodoTaxMinor'=p_tax::text then return 'duplicate'; end if;
    raise exception 'Dodo payment identity conflict';
  end if;
  base := case p_plan when 'STARTER' then 600 when 'PRO' then 1400 when 'ENTERPRISE' then 2600 else 0 end;
  if a.state not in ('session_open','active') or a.product_id<>p_product or a.plan_id<>p_plan
     or (a.subscription_id is not null and a.subscription_id<>p_subscription)
     or s.plan_id<>p_plan or s.cancelled_at is not null or s.status not in ('trialing','active','past_due','grace','locked')
     or i.gateway<>'dodo' or i.plan_id<>p_plan or i.status not in ('pending','failed') or i.currency<>'USD'
     or i.period_start<>p_start or i.period_end<>p_end or i.amount_usd*100<>base or p_total-p_tax<>base
     or coalesce(i.metadata->>'invoiceKind','')='plan_adjustment' then
    raise exception 'Dodo payment does not match authorized invoice';
  end if;
  if exists (select 1 from public.billing_invoices other where other.organization_id=p_org and other.id<>i.id
    and other.status in ('pending','paid') and coalesce(other.metadata->>'invoiceKind','')<>'plan_adjustment'
    and other.period_start<p_end and other.period_end>p_start) then
    raise exception 'overlapping invoice requires reconciliation';
  end if;
  if s.status='trialing' and (s.trial_ends_at is null or p_start<>s.trial_ends_at) then
    raise exception 'Dodo trial period mismatch';
  end if;
  preserve_trial := s.status='trialing' and s.trial_ends_at>v_now;
  insert into public.dodo_payment_claims(environment,payment_id,attempt_id,invoice_id) values('live',p_payment,p_attempt,i.id);
  update public.billing_invoices set status='paid',paid_at=v_now,raw_status='Paid',gateway_reference=p_payment,
    metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('dodoGrossMinor',p_total,'dodoTaxMinor',p_tax,
      'lastPaidGateway','dodo','lastPaidInvoiceId',i.id,'lastPaidReference',i.reference) where id=i.id;
  update public.dodo_checkout_attempts set state='active',subscription_id=p_subscription,updated_at=v_now where id=a.id;
  update public.billing_subscriptions set status=case when preserve_trial then 'trialing' else 'active' end,
    gateway='dodo',current_period_start=case when current_period_end is null or current_period_end<=p_end then p_start else current_period_start end,
    current_period_end=case when current_period_end is null or current_period_end<=p_end then p_end else current_period_end end,
    grace_until=null,switch_deadline=null,last_payment_at=v_now,
    metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('lastPaidGateway','dodo','lastPaidInvoiceId',i.id,'lastPaidReference',i.reference)
      || case when preserve_trial then jsonb_build_object('prepaidThrough',p_end,'prepayPaidAt',v_now) else '{}'::jsonb end
    where organization_id=p_org;
  return 'applied';
end $$;
revoke all on function public.settle_verified_dodo_payment(uuid,uuid,text,text,text,text,timestamptz,timestamptz,integer,integer) from public,anon,authenticated;
grant execute on function public.settle_verified_dodo_payment(uuid,uuid,text,text,text,text,timestamptz,timestamptz,integer,integer) to service_role;
