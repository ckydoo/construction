-- Accept quarterly and annual card payments as well as monthly ones.
--
-- Replaces one function; no table, column or existing row changes. Monthly
-- payments are checked exactly as before, so it is safe to apply before the
-- app version that offers longer terms. To undo, recreate settle_dodo_payment
-- from 20261222000000_dodo_subscriptions.sql.
-- An upgrade adjustment is at most the largest annual price difference, USD 200.

create or replace function public.settle_dodo_payment(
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
  v_length interval := p_end - p_start;
  v_term text;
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
  if p_kind = 'period' then
    v_term := case when v_length between interval '27 days' and interval '32 days' then 'MONTHLY'
      when v_length between interval '88 days' and interval '94 days' then 'QUARTERLY'
      when v_length between interval '364 days' and interval '367 days' then 'ANNUAL' end;
    if v_term is null or v_base is distinct from (case p_plan || ' ' || v_term
        when 'STARTER MONTHLY' then 600 when 'PRO MONTHLY' then 1400 when 'ENTERPRISE MONTHLY' then 2600
        when 'STARTER QUARTERLY' then 1620 when 'PRO QUARTERLY' then 3780 when 'ENTERPRISE QUARTERLY' then 7020
        when 'STARTER ANNUAL' then 6000 when 'PRO ANNUAL' then 14000 when 'ENTERPRISE ANNUAL' then 26000 end) then
      raise exception 'Dodo payment does not match a plan price';
    end if;
  end if;
  if p_kind = 'adjustment' and v_base > 20000 then raise exception 'Dodo adjustment is too large'; end if;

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
        'dodoSubscriptionId', p_subscription, 'dodoGrossMinor', p_total, 'dodoTaxMinor', p_tax, 'taxIncluded', false)
        || case when v_term is null then '{}'::jsonb else jsonb_build_object('term', v_term) end)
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
          || case when v_term is null then '{}'::jsonb else jsonb_build_object('term', v_term) end
          || case when p_kind = 'period' and s.status = 'trialing' then jsonb_build_object('prepaidThrough', p_end) else '{}'::jsonb end
      where organization_id = p_org;
  end if;
  return case when v_overlap then 'applied_overlap' else 'applied' end;
end $$;
