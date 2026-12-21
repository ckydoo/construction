-- Exported unchanged from the live migration history: 202610150042 m2_financial_payments_reconciliation.
-- Migration: 202610150042_m2_financial_payments_reconciliation.sql
-- Description: Client claim payments audit table, partial payment recording, and project cash-flow reconciliation

-- 1. Create finance.claim_payments table
create table if not exists finance.claim_payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on delete cascade,
  claim_id uuid not null references finance.progress_claims(id) on delete cascade,
  project_id uuid not null references projects.projects(id) on delete cascade,
  payment_amount numeric(15, 2) not null check (payment_amount > 0),
  payment_date date not null default current_date,
  payment_method text not null default 'bank_transfer' check (payment_method in (
    'bank_transfer', 'cheque', 'electronic_funds_transfer', 'cash', 'other'
  )),
  reference_code text,
  notes text,
  recorded_by_user_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
-- Unique reference code per tenant (ignoring nulls and empty strings)
create unique index if not exists idx_claim_payments_tenant_ref
on finance.claim_payments (tenant_id, reference_code)
where reference_code is not null and trim(reference_code) != '';
-- 2. Table Ownership and Grants
alter table finance.claim_payments owner to m2_finance_owner;
grant select, insert, update, delete on finance.claim_payments to authenticated, service_role, m2_finance_owner;
-- 3. Force Row Level Security
alter table finance.claim_payments enable row level security;
alter table finance.claim_payments force row level security;
create policy finance_owner_claim_payments on finance.claim_payments to m2_finance_owner using (true) with check (true);
-- 4. RPC: record_claim_payment
create or replace function rpc_private.record_claim_payment(
  p_tenant_id uuid,
  p_claim_id uuid,
  p_payment_amount numeric,
  p_payment_date date default current_date,
  p_payment_method text default 'bank_transfer',
  p_reference_code text default null,
  p_notes text default null,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language plpgsql
security definer
set search_path = finance, projects, platform, iam, security, operations, pg_temp
as $$
declare
  v_user_id uuid;
  v_membership_id uuid;
  v_claim finance.progress_claims;
  v_existing_payment finance.claim_payments;
  v_payment_id uuid;
  v_new_paid numeric(15, 2);
  v_new_status text;
  v_target_amount numeric(15, 2);
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_membership_id := security.active_membership_id(p_tenant_id);
  if v_membership_id is null then
    raise exception 'Active membership in tenant % required', p_tenant_id using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.certify_claims')
     and not security.has_permission(p_tenant_id, 'finance.manage_claims') then
    raise exception 'Permission finance.manage_claims or finance.certify_claims required' using errcode = '42501';
  end if;

  if p_payment_amount <= 0 then
    raise exception 'Payment amount must be greater than zero' using errcode = '22000';
  end if;

  -- Lock claim row to prevent concurrent race conditions
  select * into v_claim
  from finance.progress_claims
  where id = p_claim_id and tenant_id = p_tenant_id
  for update;

  if v_claim.id is null then
    raise exception 'Progress claim not found' using errcode = 'P0002';
  end if;

  v_target_amount := coalesce(v_claim.certified_amount, v_claim.net_claimed_amount);
  if v_target_amount is null or v_target_amount <= 0 then
    raise exception 'Progress claim has no certified or net claimed amount' using errcode = '22000';
  end if;

  -- Check for duplicate reference code or idempotent replay
  if p_reference_code is not null and trim(p_reference_code) != '' then
    select * into v_existing_payment
    from finance.claim_payments
    where tenant_id = p_tenant_id
      and reference_code = trim(p_reference_code)
    limit 1;

    if v_existing_payment.id is not null then
      if v_existing_payment.claim_id = v_claim.id and v_existing_payment.payment_amount = p_payment_amount then
        -- Idempotent return of already recorded payment
        return jsonb_build_object(
          'payment_id', v_existing_payment.id,
          'claim_id', v_claim.id,
          'claim_number', v_claim.claim_number,
          'payment_amount', v_existing_payment.payment_amount,
          'total_paid_amount', v_claim.paid_amount,
          'remaining_balance', greatest(0.00, v_target_amount - v_claim.paid_amount),
          'status', v_claim.status
        );
      else
        raise exception 'Payment reference code % already exists for this tenant', trim(p_reference_code) using errcode = '23505';
      end if;
    end if;
  end if;

  -- Overpayment checks
  if v_claim.status = 'paid' or coalesce(v_claim.paid_amount, 0.00) >= v_target_amount then
    raise exception 'Progress claim is already fully settled' using errcode = '22000';
  end if;

  v_new_paid := coalesce(v_claim.paid_amount, 0.00) + p_payment_amount;
  if v_new_paid > v_target_amount then
    raise exception 'Payment amount % exceeds remaining balance of %',
      p_payment_amount, (v_target_amount - coalesce(v_claim.paid_amount, 0.00))
      using errcode = '22000';
  end if;

  if v_new_paid >= v_target_amount then
    v_new_status := 'paid';
  else
    v_new_status := v_claim.status;
  end if;

  -- Insert payment audit record
  insert into finance.claim_payments (
    tenant_id,
    claim_id,
    project_id,
    payment_amount,
    payment_date,
    payment_method,
    reference_code,
    notes,
    recorded_by_user_id
  ) values (
    p_tenant_id,
    v_claim.id,
    v_claim.project_id,
    p_payment_amount,
    coalesce(p_payment_date, current_date),
    coalesce(p_payment_method, 'bank_transfer'),
    trim(p_reference_code),
    trim(p_notes),
    v_user_id
  ) returning id into v_payment_id;

  -- Update progress claim balance and status
  update finance.progress_claims
  set paid_amount = v_new_paid,
      status = v_new_status,
      paid_at = case when v_new_status = 'paid' then clock_timestamp() else paid_at end,
      updated_at = clock_timestamp()
  where id = v_claim.id;

  -- Audit event
  insert into operations.audit_events (
    id, tenant_id, scope, occurred_at, actor_user_id, actor_membership_id,
    request_id, correlation_id, action, target_type, target_id, outcome, details
  ) values (
    gen_random_uuid(), p_tenant_id, 'tenant', clock_timestamp(), v_user_id, v_membership_id,
    coalesce(p_request_id, gen_random_uuid()), coalesce(p_correlation_id, gen_random_uuid()),
    'record_claim_payment', 'claim_payment', v_payment_id::text, 'succeeded',
    jsonb_build_object(
      'claim_id', v_claim.id,
      'claim_number', v_claim.claim_number,
      'payment_amount', p_payment_amount,
      'previous_paid', v_claim.paid_amount,
      'new_total_paid', v_new_paid,
      'target_amount', v_target_amount,
      'remaining_balance', greatest(0.00, v_target_amount - v_new_paid),
      'status', v_new_status,
      'reference_code', p_reference_code
    )
  );

  return jsonb_build_object(
    'payment_id', v_payment_id,
    'claim_id', v_claim.id,
    'claim_number', v_claim.claim_number,
    'payment_amount', p_payment_amount,
    'total_paid_amount', v_new_paid,
    'remaining_balance', greatest(0.00, v_target_amount - v_new_paid),
    'status', v_new_status
  );
end;
$$;
alter function rpc_private.record_claim_payment owner to m2_finance_owner;
-- 5. RPC: list_claim_payments
create or replace function rpc_private.list_claim_payments(
  p_tenant_id uuid,
  p_claim_id uuid default null,
  p_project_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = finance, projects, platform, iam, security, pg_temp
as $$
declare
  v_user_id uuid;
  v_res jsonb;
begin
  v_user_id := security.current_user_id();
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not security.has_permission(p_tenant_id, 'finance.read') then
    raise exception 'Permission finance.read required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', cp.id,
      'tenant_id', cp.tenant_id,
      'claim_id', cp.claim_id,
      'project_id', cp.project_id,
      'claim_number', pc.claim_number,
      'payment_amount', cp.payment_amount,
      'payment_date', cp.payment_date,
      'payment_method', cp.payment_method,
      'reference_code', cp.reference_code,
      'notes', cp.notes,
      'created_at', cp.created_at
    ) order by cp.payment_date desc, cp.created_at desc
  ), '[]'::jsonb)
  into v_res
  from finance.claim_payments cp
  join finance.progress_claims pc on pc.id = cp.claim_id
  where cp.tenant_id = p_tenant_id
    and (p_claim_id is null or cp.claim_id = p_claim_id)
    and (p_project_id is null or cp.project_id = p_project_id);

  return v_res;
end;
$$;
alter function rpc_private.list_claim_payments owner to m2_finance_owner;
-- 6. Public wrappers
create or replace function public.record_claim_payment(
  p_tenant_id uuid,
  p_claim_id uuid,
  p_payment_amount numeric,
  p_payment_date date default current_date,
  p_payment_method text default 'bank_transfer',
  p_reference_code text default null,
  p_notes text default null,
  p_request_id uuid default gen_random_uuid(),
  p_correlation_id uuid default gen_random_uuid()
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select rpc_private.record_claim_payment(
    p_tenant_id, p_claim_id, p_payment_amount, p_payment_date,
    p_payment_method, p_reference_code, p_notes,
    p_request_id, p_correlation_id
  );
$$;
create or replace function public.list_claim_payments(
  p_tenant_id uuid,
  p_claim_id uuid default null,
  p_project_id uuid default null
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select rpc_private.list_claim_payments(
    p_tenant_id, p_claim_id, p_project_id
  );
$$;
grant execute on function public.record_claim_payment(uuid, uuid, numeric, date, text, text, text, uuid, uuid) to authenticated, service_role;
grant execute on function public.list_claim_payments(uuid, uuid, uuid) to authenticated, service_role;
