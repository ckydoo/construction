-- Dodo card subscriptions for customers outside Zimbabwe.
--
-- Additive: no existing row changes and nothing is charged. The app uses this
-- only when DODO_LIVE_BILLING_ENABLED=true and every live credential is set.
-- Callers must first read the payment and subscription from Dodo's own API.
-- Dodo decides the billing dates; these functions record them atomically.

alter table public.billing_subscriptions drop constraint billing_subscriptions_gateway_check;
alter table public.billing_subscriptions add constraint billing_subscriptions_gateway_check
  check (gateway in ('none','stripe','paynow','dpo','mock','dodo'));
alter table public.billing_invoices drop constraint billing_invoices_gateway_check;
alter table public.billing_invoices add constraint billing_invoices_gateway_check
  check (gateway in ('stripe','paynow','dpo','mock','dodo'));

alter table public.dodo_checkout_attempts
  add column checkout_url text,
  -- Time the workspace already had when checkout opened: free trial or paid.
  add column covered_until timestamptz,
  add column covered_kind text check (covered_kind in ('trial','paid')),
  add column plan_change_requested_at timestamptz;

-- A sandbox attempt must not block a real one for the same workspace.
drop index public.dodo_one_open_attempt_per_org;
create unique index dodo_one_open_attempt_per_org
  on public.dodo_checkout_attempts (organization_id, environment) where state <> 'closed';

-- Record what Dodo says about a subscription, and apply the access rules.
-- An active subscription is never treated as proof of payment.
create function public.observe_dodo_subscription(
  p_environment text, p_org uuid, p_attempt uuid, p_subscription text, p_product text, p_plan text,
  p_status text, p_cancel_at_period_end boolean, p_next_billing_at timestamptz, p_now timestamptz default now()
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  s public.billing_subscriptions%rowtype;
  a public.dodo_checkout_attempts%rowtype;
  v_before text;
  v_bound boolean := false;
  v_terminal boolean := p_status in ('cancelled','expired','failed');
  v_prepaid boolean;
  v_covered timestamptz;
begin
  if p_environment is null or p_org is null or p_attempt is null or p_now is null or p_cancel_at_period_end is null
     or p_subscription is null or p_subscription !~ '^sub_[A-Za-z0-9_-]{1,190}$' or p_product is null
     or p_plan is null or p_plan not in ('STARTER','PRO','ENTERPRISE') or p_status is null
     or p_status not in ('pending','active','on_hold','past_due','paused','cancelled','failed','expired') then
    raise exception 'invalid Dodo observation';
  end if;
  -- Every function here locks the workspace subscription first.
  select * into s from public.billing_subscriptions where organization_id = p_org for update;
  if not found then raise exception 'subscription not found'; end if;
  select * into a from public.dodo_checkout_attempts
    where id = p_attempt and organization_id = p_org and environment = p_environment for update;
  if not found then raise exception 'Dodo attempt not found'; end if;
  if a.subscription_id is not null and a.subscription_id <> p_subscription then
    raise exception 'Dodo attempt belongs to another subscription';
  end if;
  v_before := s.status;

  if a.subscription_id is null then
    -- The customer has not finished paying or authorising a card.
    if p_status in ('pending','failed') then
      return jsonb_build_object('result','unbound','before',v_before,'after',v_before);
    end if;
    if exists (select 1 from public.dodo_checkout_attempts o where o.organization_id = p_org
        and o.environment = p_environment and o.id <> a.id and o.state <> 'closed' and o.subscription_id is not null) then
      return jsonb_build_object('result','duplicate_mandate','before',v_before,'after',v_before);
    end if;
    -- A link opened before a plan change may be the one the customer finished.
    update public.dodo_checkout_attempts set state = 'closed', updated_at = p_now
      where organization_id = p_org and environment = p_environment and id <> a.id and state <> 'closed';
    v_bound := true;
    -- Only one provider may collect: withdraw unpaid subscription invoices.
    update public.billing_invoices set status = 'cancelled', cancelled_at = p_now,
        failure_reason = 'Replaced by card subscription',
        metadata = metadata || jsonb_build_object('replacedByDodo', true, 'statusBeforeDodo', status)
      where organization_id = p_org and gateway <> 'dodo' and status in ('pending','failed');
    -- Overdue workspaces carry the dates of an invoice that was never paid.
    if s.status in ('grace','past_due','locked','cancelled') then
      s.current_period_start := null; s.current_period_end := null;
    end if;
    s.gateway := 'dodo';
    s.metadata := s.metadata || jsonb_build_object('dodoAttemptId', a.id);
  end if;

  update public.dodo_checkout_attempts set
      state = case when v_terminal then 'closed' else 'active' end,
      subscription_id = p_subscription, product_id = p_product, plan_id = p_plan, provider_status = p_status,
      cancel_at_period_end = p_cancel_at_period_end, next_billing_at = p_next_billing_at, updated_at = p_now
    where id = a.id;

  -- An older subscription must not change access granted by a newer one.
  if s.gateway <> 'dodo' or s.metadata->>'dodoAttemptId' is distinct from a.id::text then
    return jsonb_build_object('result','not_current','before',v_before,'after',v_before);
  end if;

  s.plan_id := p_plan;
  if s.pending_plan_id = p_plan or s.pending_plan_effective_at < p_now - interval '2 days' or v_terminal then
    s.pending_plan_id := null; s.pending_plan_effective_at := null;
  end if;
  s.cancelled_at := case when p_cancel_at_period_end or v_terminal then coalesce(s.cancelled_at, p_now) end;
  s.metadata := s.metadata || jsonb_build_object('dodoMandate', case when v_terminal then 'ended' else 'active' end,
    'cancelAtPeriodEnd', p_cancel_at_period_end);
  v_prepaid := coalesce(s.metadata ? 'prepaidThrough', false);

  -- Dodo counts free time in whole days, so its first charge can fall up to two
  -- days after the time already covered. Give that gap to the customer.
  if s.status <> 'comped' and p_status = 'active' and p_next_billing_at > p_now and a.covered_until is not null
     and p_next_billing_at <= a.covered_until + interval '2 days 1 hour'
     and not exists (select 1 from public.dodo_payment_claims c where c.attempt_id = a.id) then
    if a.covered_kind = 'paid' then
      s.status := case when s.status = 'trialing' and s.trial_ends_at > p_now then 'trialing' else 'active' end;
      s.current_period_end := greatest(s.current_period_end, a.covered_until, p_next_billing_at);
    else
      s.status := 'trialing';
      s.trial_ends_at := greatest(s.trial_ends_at, p_next_billing_at);
    end if;
    s.grace_until := null;
  end if;

  if s.status <> 'comped' then
    v_covered := case when s.status = 'trialing'
      then greatest(s.trial_ends_at, case when v_prepaid or a.covered_kind = 'paid' then s.current_period_end end)
      else s.current_period_end end;
    if v_covered > p_now then
      if s.status = 'trialing' and s.trial_ends_at <= p_now then s.status := 'active'; end if;
    elsif v_terminal or (p_cancel_at_period_end and v_covered is not null) then
      s.status := 'cancelled'; s.grace_until := null;
    elsif v_covered is null then
      -- Card authorised, first charge not confirmed: earlier deadlines still apply.
      if s.status in ('grace','past_due') and s.grace_until <= p_now then
        s.status := 'locked'; s.grace_until := null;
      end if;
    elsif p_status = 'active' and p_now < v_covered + interval '1 day' then
      null; -- The renewal charge is normally confirmed within minutes.
    elsif p_now >= v_covered + interval '3 days' then
      s.status := 'locked'; s.grace_until := null;
    else
      s.status := 'past_due'; s.grace_until := v_covered + interval '3 days';
    end if;
  end if;

  update public.billing_subscriptions set gateway = s.gateway, plan_id = s.plan_id, status = s.status,
      pending_plan_id = s.pending_plan_id, pending_plan_effective_at = s.pending_plan_effective_at,
      trial_ends_at = s.trial_ends_at, current_period_start = s.current_period_start,
      current_period_end = s.current_period_end, grace_until = s.grace_until, switch_deadline = null,
      cancelled_at = s.cancelled_at, metadata = s.metadata
    where organization_id = p_org;
  return jsonb_build_object('result', case when v_bound then 'bound' else 'observed' end, 'before', v_before, 'after', s.status);
end $$;

-- Record one successful Dodo payment exactly once: claim, paid invoice, access.
create function public.settle_dodo_payment(
  p_environment text, p_org uuid, p_attempt uuid, p_payment text, p_subscription text, p_plan text, p_kind text,
  p_start timestamptz, p_end timestamptz, p_total integer, p_tax integer, p_paid_at timestamptz, p_now timestamptz default now()
) returns text language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  s public.billing_subscriptions%rowtype;
  a public.dodo_checkout_attempts%rowtype;
  c public.dodo_payment_claims%rowtype;
  v_base integer := p_total - p_tax;
  v_token text;
  v_invoice uuid;
  v_current boolean;
  v_overlap boolean := false;
begin
  if p_environment is null or p_org is null or p_attempt is null or p_payment is null
     or p_payment !~ '^pay_[A-Za-z0-9_-]{1,190}$' or p_subscription is null or p_plan is null or p_kind is null
     or p_kind not in ('period','adjustment') or p_start is null or p_end is null or p_end <= p_start
     or p_total is null or p_tax is null or p_tax < 0 or v_base <= 0 or p_paid_at is null then
    raise exception 'invalid Dodo settlement';
  end if;
  select * into s from public.billing_subscriptions where organization_id = p_org for update;
  if not found then raise exception 'subscription not found'; end if;
  select * into a from public.dodo_checkout_attempts
    where id = p_attempt and organization_id = p_org and environment = p_environment for update;
  if not found or a.subscription_id is distinct from p_subscription then raise exception 'Dodo attempt mismatch'; end if;
  select * into c from public.dodo_payment_claims where environment = p_environment and payment_id = p_payment;
  if found then
    if c.attempt_id = p_attempt then return 'duplicate'; end if;
    raise exception 'Dodo payment identity conflict';
  end if;
  if p_kind = 'period' and (v_base is distinct from (case p_plan when 'STARTER' then 600 when 'PRO' then 1400 when 'ENTERPRISE' then 2600 end)
      or p_end - p_start not between interval '27 days' and interval '32 days') then
    raise exception 'Dodo payment does not match a monthly plan';
  end if;
  if p_kind = 'adjustment' and v_base > 2000 then raise exception 'Dodo adjustment is too large'; end if;

  v_current := s.gateway = 'dodo' and s.metadata->>'dodoAttemptId' = a.id::text;
  if p_kind = 'period' then
    v_overlap := not v_current or exists (select 1 from public.billing_invoices i where i.organization_id = p_org and i.status = 'paid'
      and coalesce(i.metadata->>'invoiceKind','') <> 'plan_adjustment'
      and i.period_start < p_end - interval '2 days' and i.period_end > p_start + interval '2 days');
  end if;
  v_token := 'MYLA-' || to_char(p_paid_at at time zone 'UTC','YYYYMM') || '-' || upper(substr(md5(p_environment || p_payment),1,12));
  insert into public.billing_invoices (organization_id, invoice_number, reference, plan_id, gateway, amount_usd, currency,
      status, period_start, period_end, due_at, paid_at, gateway_reference, raw_status, metadata)
    values (p_org, v_token, v_token, p_plan, 'dodo', v_base / 100.0, 'USD', 'paid', p_start, p_end, p_start, p_paid_at, p_payment, 'Paid',
      jsonb_build_object('invoiceKind', case p_kind when 'adjustment' then 'plan_adjustment' else 'subscription_renewal' end,
        'dodoSubscriptionId', p_subscription, 'dodoGrossMinor', p_total, 'dodoTaxMinor', p_tax, 'taxIncluded', false))
    returning id into v_invoice;
  insert into public.dodo_payment_claims (environment, payment_id, attempt_id, invoice_id)
    values (p_environment, p_payment, p_attempt, v_invoice);

  if v_current then
    if p_kind = 'period' and p_end > coalesce(s.current_period_end, '-infinity') then
      s.current_period_start := p_start; s.current_period_end := p_end;
    end if;
    if p_kind = 'period' and p_end > p_now and s.status <> 'comped'
       and not (s.status = 'trialing' and s.trial_ends_at > p_now) then
      s.status := 'active'; s.grace_until := null;
    end if;
    update public.billing_subscriptions set status = s.status, grace_until = s.grace_until,
        current_period_start = s.current_period_start, current_period_end = s.current_period_end, switch_deadline = null,
        last_payment_at = greatest(last_payment_at, p_paid_at),
        metadata = metadata || jsonb_build_object('lastPaidGateway','dodo','lastPaidInvoiceId',v_invoice,'lastPaidReference',v_token)
          || case when p_kind = 'period' and s.status = 'trialing' then jsonb_build_object('prepaidThrough', p_end) else '{}'::jsonb end
      where organization_id = p_org;
  end if;
  return case when v_overlap then 'applied_overlap' else 'applied' end;
end $$;

revoke all on function public.observe_dodo_subscription(text,uuid,uuid,text,text,text,text,boolean,timestamptz,timestamptz) from public, anon, authenticated;
revoke all on function public.settle_dodo_payment(text,uuid,uuid,text,text,text,text,timestamptz,timestamptz,integer,integer,timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.observe_dodo_subscription(text,uuid,uuid,text,text,text,text,boolean,timestamptz,timestamptz) to service_role;
grant execute on function public.settle_dodo_payment(text,uuid,uuid,text,text,text,text,timestamptz,timestamptz,integer,integer,timestamptz,timestamptz) to service_role;
