-- Staging-only persistence for a future Dodo integration. This migration does
-- not enable checkout, schedule charges, change existing gateway constraints or
-- grant customers access. Application settlement/processing is not yet wired.
create table public.dodo_checkout_attempts (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  environment text not null check (environment in ('test','live')),
  plan_id text not null check (plan_id in ('STARTER','PRO','ENTERPRISE')),
  product_id text not null check (length(product_id) between 1 and 200),
  state text not null default 'reserved' check (state in ('reserved','unknown','session_open','active','closed')),
  checkout_session_id text,
  subscription_id text,
  provider_status text,
  cancel_at_period_end boolean not null default false,
  next_billing_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (environment, checkout_session_id),
  unique (environment, subscription_id),
  unique (id, environment)
);
-- Unknown includes timeouts: never replace one without provider reconciliation.
-- This also prevents simultaneous test/live attempts for one organization.
create unique index dodo_one_open_attempt_per_org on public.dodo_checkout_attempts (organization_id)
  where state <> 'closed';

create table public.dodo_webhook_inbox (
  environment text not null check (environment in ('test','live')),
  event_id text not null check (length(event_id) between 1 and 200),
  event_type text not null check (length(event_type) between 1 and 200),
  payload jsonb not null,
  payload_sha256 text not null check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  primary key (environment, event_id)
);

create table public.dodo_payment_claims (
  environment text not null check (environment in ('test','live')),
  payment_id text not null check (length(payment_id) between 1 and 200),
  attempt_id uuid not null,
  invoice_id uuid not null references public.billing_invoices(id) on delete restrict,
  created_at timestamptz not null default now(),
  foreign key (attempt_id, environment) references public.dodo_checkout_attempts(id, environment) on delete restrict,
  primary key (environment, payment_id),
  unique (invoice_id)
);

-- Sandbox observations only: test payments never settle a real billing invoice
-- or change access. This is intentionally separate from dodo_payment_claims.
create table public.dodo_test_payments (
  payment_id text primary key check (payment_id ~ '^pay_[A-Za-z0-9_-]+$'),
  attempt_id uuid not null references public.dodo_checkout_attempts(id) on delete restrict,
  subscription_id text not null,
  total_minor integer not null check (total_minor > 0),
  tax_minor integer not null check (tax_minor >= 0 and tax_minor < total_minor),
  period_start timestamptz not null,
  period_end timestamptz not null check (period_end > period_start),
  created_at timestamptz not null default now()
);

-- Idempotent test observation; it deliberately has no access to, or effects on,
-- billing_subscriptions or billing_invoices. Only service role may invoke it.
create function public.record_dodo_test_payment(
  p_attempt uuid, p_payment text, p_subscription text, p_total integer, p_tax integer,
  p_start timestamptz, p_end timestamptz
) returns text language plpgsql security definer set search_path = pg_catalog, public as $$
declare a public.dodo_checkout_attempts%rowtype; existing public.dodo_test_payments%rowtype;
begin
  if p_attempt is null or p_payment is null or p_payment !~ '^pay_[A-Za-z0-9_-]+$'
     or p_subscription is null or p_subscription !~ '^sub_[A-Za-z0-9_-]+$'
     or p_total is null or p_tax is null or p_tax < 0 or p_total <= p_tax
     or p_start is null or p_end is null or p_end <= p_start then
    raise exception 'invalid test payment';
  end if;
  select * into a from public.dodo_checkout_attempts where id=p_attempt and environment='test' for update;
  if not found or a.state not in ('session_open','active') or
     (a.subscription_id is not null and a.subscription_id <> p_subscription) then
    raise exception 'test attempt mismatch';
  end if;
  if p_total - p_tax <> (case a.plan_id when 'STARTER' then 600 when 'PRO' then 1400 when 'ENTERPRISE' then 2600 else 0 end) then
    raise exception 'test amount mismatch';
  end if;
  select * into existing from public.dodo_test_payments where payment_id=p_payment;
  if found then
    if existing.attempt_id=p_attempt and existing.subscription_id=p_subscription and existing.total_minor=p_total
       and existing.tax_minor=p_tax and existing.period_start=p_start and existing.period_end=p_end then return 'duplicate'; end if;
    raise exception 'test payment identity conflict';
  end if;
  insert into public.dodo_test_payments(payment_id,attempt_id,subscription_id,total_minor,tax_minor,period_start,period_end)
    values (p_payment,p_attempt,p_subscription,p_total,p_tax,p_start,p_end);
  update public.dodo_checkout_attempts set state='active',subscription_id=p_subscription,updated_at=now() where id=p_attempt;
  return 'applied';
end $$;
revoke all on function public.record_dodo_test_payment(uuid,text,text,integer,integer,timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.record_dodo_test_payment(uuid,text,text,integer,integer,timestamptz,timestamptz) to service_role;

alter table public.dodo_test_payments enable row level security;
revoke all on public.dodo_test_payments from public, anon, authenticated;
grant select on public.dodo_test_payments to service_role;

alter table public.dodo_checkout_attempts enable row level security;
alter table public.dodo_webhook_inbox enable row level security;
alter table public.dodo_payment_claims enable row level security;
revoke all on public.dodo_checkout_attempts, public.dodo_webhook_inbox, public.dodo_payment_claims from public, anon, authenticated;
grant select, insert, update on public.dodo_checkout_attempts, public.dodo_webhook_inbox, public.dodo_payment_claims to service_role;
