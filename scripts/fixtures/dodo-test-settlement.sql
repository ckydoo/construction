-- LOCAL TEST FIXTURE ONLY. This is not a migration and must not be deployed.
-- Other payment rails do not yet share its locking protocol. The production
-- reconciliation contract, trial dates, cancellation and cron remain unwired.
create function public.dodo_fixture_settle(
  p_attempt uuid, p_invoice uuid, p_payment text, p_subscription text,
  p_start timestamptz, p_end timestamptz, p_total integer, p_tax integer
) returns text language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  a public.dodo_checkout_attempts%rowtype;
  s public.billing_subscriptions%rowtype;
  i public.billing_invoices%rowtype;
  c public.dodo_payment_claims%rowtype;
  base integer;
  prepaid boolean;
begin
  if p_attempt is null or p_invoice is null or p_payment is null or p_payment !~ '^pay_[A-Za-z0-9_-]+$'
      or p_subscription is null or p_subscription !~ '^sub_[A-Za-z0-9_-]+$' or p_start is null or p_end is null
      or p_total is null or p_tax is null or p_end <= p_start or p_tax < 0 or p_total <= p_tax then
    raise exception 'invalid settlement input';
  end if;
  -- This fixture is called only after provider signature/API verification. It
  -- accepts test attempts only and its caller must use an isolated database.
  select * into a from public.dodo_checkout_attempts where id = p_attempt and environment = 'test' for update;
  if not found then raise exception 'attempt not found'; end if;
  select * into s from public.billing_subscriptions where organization_id = a.organization_id for update;
  if not found then raise exception 'subscription not found'; end if;
  select * into i from public.billing_invoices where id = p_invoice for update;
  if not found then raise exception 'invoice not found'; end if;
  select * into c from public.dodo_payment_claims where environment = 'test' and payment_id = p_payment;
  if found then
    if c.attempt_id = p_attempt and c.invoice_id = p_invoice and i.status = 'paid'
       and i.gateway_reference = p_payment and a.subscription_id = p_subscription
       and i.period_start = p_start and i.period_end = p_end
       and i.amount_usd * 100 = p_total - p_tax
       and i.metadata->>'dodoTaxMinor' = p_tax::text and i.metadata->>'dodoGrossMinor' = p_total::text then return 'duplicate'; end if;
    raise exception 'payment identity conflict';
  end if;
  base := case a.plan_id when 'STARTER' then 600 when 'PRO' then 1400 when 'ENTERPRISE' then 2600 else 0 end;
  if a.state not in ('session_open','active') or (a.subscription_id is not null and a.subscription_id <> p_subscription)
     or s.plan_id <> a.plan_id or s.cancelled_at is not null or s.status not in ('trialing','active','past_due','grace','locked')
     or i.organization_id <> a.organization_id or i.plan_id <> a.plan_id or i.gateway <> 'dodo'
     or i.status <> 'pending' or i.currency <> 'USD' or i.period_start <> p_start or i.period_end <> p_end
     or i.amount_usd * 100 <> base or p_total - p_tax <> base
     or coalesce(i.metadata->>'invoiceKind','') = 'plan_adjustment' then
    raise exception 'settlement does not match authorized invoice';
  end if;
  if exists (select 1 from public.billing_invoices other where other.organization_id = a.organization_id
      and other.id <> i.id and other.status in ('pending','paid')
      and coalesce(other.metadata->>'invoiceKind','') <> 'plan_adjustment'
      and other.period_start < p_end and other.period_end > p_start) then
    raise exception 'overlapping invoice requires reconciliation';
  end if;
  prepaid := s.status = 'trialing' and s.trial_ends_at > now();
  if prepaid and p_start <> s.trial_ends_at then raise exception 'trial period mismatch'; end if;
  insert into public.dodo_payment_claims(environment,payment_id,attempt_id,invoice_id) values ('test',p_payment,p_attempt,p_invoice);
  update public.billing_invoices set status='paid', paid_at=now(), gateway_reference=p_payment,
      metadata=coalesce(metadata,'{}'::jsonb) || jsonb_build_object('dodoTaxMinor',p_tax,'dodoGrossMinor',p_total)
    where id=p_invoice;
  update public.dodo_checkout_attempts set state='active', subscription_id=p_subscription, updated_at=now() where id=p_attempt;
  -- Never shorten a newer paid period when delayed webhooks arrive.
  update public.billing_subscriptions set
    status=case when prepaid then 'trialing' else 'active' end,
    current_period_start=case when current_period_end is null or current_period_end <= p_end then p_start else current_period_start end,
    current_period_end=case when current_period_end is null or current_period_end <= p_end then p_end else current_period_end end,
    last_payment_at=now(), grace_until=null
    where organization_id=a.organization_id;
  return 'applied';
end $$;
revoke all on function public.dodo_fixture_settle(uuid,uuid,text,text,timestamptz,timestamptz,integer,integer) from public, anon, authenticated;
grant execute on function public.dodo_fixture_settle(uuid,uuid,text,text,timestamptz,timestamptz,integer,integer) to service_role;
