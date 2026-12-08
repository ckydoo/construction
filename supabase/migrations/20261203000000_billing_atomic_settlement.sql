-- Additive, disabled-by-default settlement primitive. DO NOT DEPLOY until the
-- coordinated gateway rollout and real-provider reconciliation are complete.
-- This function records a verified existing Paynow/DPO payment; it does not
-- initiate a checkout or guarantee that another provider cannot charge.
create table public.billing_settlement_claims (
  invoice_id uuid primary key references public.billing_invoices(id) on delete restrict,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  provider text not null check (provider in ('paynow','dpo','mock')),
  gateway_reference text,
  created_at timestamptz not null default now()
);
alter table public.billing_settlement_claims enable row level security;
revoke all on public.billing_settlement_claims from public, anon, authenticated;
grant select on public.billing_settlement_claims to service_role;

create function public.settle_verified_billing_invoice(
  p_org uuid, p_invoice uuid, p_provider text, p_expected_reference text, p_expected_amount numeric,
  p_expected_period_start timestamptz, p_expected_period_end timestamptz, p_gateway_reference text,
  p_transaction_token text, p_wallet_subscription text, p_wallet_customer text,
  p_email text, p_raw_status text, p_approval text
) returns text language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  s public.billing_subscriptions%rowtype;
  i public.billing_invoices%rowtype;
  claim public.billing_settlement_claims%rowtype;
  is_adjustment boolean;
  is_prepay boolean;
  is_dpo boolean;
  v_invoice_metadata jsonb;
  v_dpo_metadata jsonb;
  v_sub_metadata jsonb;
  v_change_id uuid;
  v_now timestamptz := now();
begin
  if p_org is null or p_invoice is null or p_expected_reference is null or p_expected_amount is null
     or p_expected_period_start is null or p_expected_period_end is null
     or p_provider is null or p_provider not in ('paynow','dpo','mock')
     or ((p_wallet_subscription is null) <> (p_wallet_customer is null))
     or (p_wallet_subscription is not null and (length(p_wallet_subscription)=0 or length(p_wallet_customer)=0)) then
    raise exception 'invalid settlement request';
  end if;
  -- All settlement paths must lock organization subscription before invoice.
  select * into s from public.billing_subscriptions where organization_id=p_org for update;
  if not found then raise exception 'subscription not found'; end if;
  select * into i from public.billing_invoices where id=p_invoice and organization_id=p_org for update;
  if not found then raise exception 'invoice not found'; end if;
  if i.reference is distinct from p_expected_reference or i.amount_usd is distinct from p_expected_amount
     or i.period_start is distinct from p_expected_period_start or i.period_end is distinct from p_expected_period_end then
    raise exception 'verified invoice changed';
  end if;
  if not ((p_provider='paynow' and i.gateway='paynow') or (p_provider='dpo' and i.gateway='dpo')
      or (p_provider='mock' and i.gateway in ('paynow','mock'))) then raise exception 'provider mismatch'; end if;
  select * into claim from public.billing_settlement_claims where invoice_id=p_invoice;
  if found then
    if i.status='paid' and claim.organization_id=p_org and claim.provider=p_provider
       and claim.gateway_reference is not distinct from nullif(p_gateway_reference,'') then return 'duplicate'; end if;
    raise exception 'settlement identity conflict';
  end if;
  -- A paid invoice without a claim may have been partially applied by legacy
  -- code: never silently mark it repaired or reapply it without reconciliation.
  if i.status='paid' then raise exception 'legacy paid invoice requires reconciliation'; end if;
  if i.status not in ('pending','failed') or i.currency <> 'USD' or i.period_end <= i.period_start then
    raise exception 'invoice cannot be settled';
  end if;
  is_adjustment := coalesce(i.metadata->>'invoiceKind','')='plan_adjustment';
  if not is_adjustment and exists (
    select 1 from public.billing_invoices other
     where other.organization_id=p_org and other.id<>i.id and other.status='paid'
       and coalesce(other.metadata->>'invoiceKind','')<>'plan_adjustment'
       and other.period_start < i.period_end and other.period_end > i.period_start
  ) then raise exception 'overlapping paid invoice requires reconciliation'; end if;
  if not is_adjustment and s.status='trialing' and
     (s.trial_ends_at is null or not coalesce((i.metadata->>'prepayAfterTrial')::boolean,false)
      or i.period_start<>s.trial_ends_at) then
    raise exception 'trial period mismatch';
  end if;
  is_prepay := not is_adjustment and s.status='trialing' and s.trial_ends_at>v_now
    and coalesce((i.metadata->>'prepayAfterTrial')::boolean,false);
  is_dpo := i.gateway in ('dpo','mock') and (i.metadata ? 'dpo' or p_provider='dpo' or p_wallet_subscription is not null);
  if p_wallet_subscription is not null and not is_dpo then raise exception 'wallet gateway mismatch'; end if;
  v_dpo_metadata := coalesce(i.metadata->'dpo','{}'::jsonb);
  if p_transaction_token is not null then v_dpo_metadata := v_dpo_metadata || jsonb_build_object('transactionToken',p_transaction_token); end if;
  if p_approval is not null then v_dpo_metadata := v_dpo_metadata || jsonb_build_object('lastApproval',p_approval); end if;
  v_invoice_metadata := coalesce(i.metadata,'{}'::jsonb) || jsonb_build_object(
    'lastPaidGateway',p_provider,'lastPaidInvoiceId',i.id,'lastPaidReference',i.reference);
  if v_dpo_metadata <> '{}'::jsonb then v_invoice_metadata := v_invoice_metadata || jsonb_build_object('dpo',v_dpo_metadata); end if;
  if p_wallet_subscription is not null then v_invoice_metadata := v_invoice_metadata || jsonb_build_object('dpoTokenised',true); end if;
  insert into public.billing_settlement_claims(invoice_id,organization_id,provider,gateway_reference)
    values(i.id,p_org,p_provider,nullif(p_gateway_reference,''));
  update public.billing_invoices set status='paid', paid_at=v_now, raw_status=coalesce(nullif(p_raw_status,''),'Paid'),
    gateway_reference=coalesce(nullif(p_gateway_reference,''),gateway_reference),metadata=v_invoice_metadata where id=i.id;
  if is_adjustment then
    if i.metadata#>>'{planChange,id}' is not null then
      v_change_id := (i.metadata#>>'{planChange,id}')::uuid;
      update public.billing_plan_changes set status='applied',applied_at=v_now
       where id=v_change_id and organization_id=p_org and adjustment_invoice_id=i.id
         and status in ('pending','payment_pending');
      if not found then raise exception 'plan change mismatch'; end if;
    end if;
    update public.billing_subscriptions set last_payment_at=v_now,
      metadata=coalesce(metadata,'{}'::jsonb) || jsonb_build_object('outstandingPlanAdjustmentId',null,'lastPaidInvoiceId',i.id)
      where organization_id=p_org;
  else
    v_sub_metadata := coalesce(s.metadata,'{}'::jsonb) || jsonb_build_object(
      'lastPaidGateway',p_provider,'lastPaidInvoiceId',i.id,'lastPaidReference',i.reference);
    if is_prepay then v_sub_metadata := v_sub_metadata || jsonb_build_object('prepaidThrough',i.period_end,'prepayPaidAt',v_now); end if;
    if p_wallet_subscription is not null then v_sub_metadata := v_sub_metadata || jsonb_build_object('dpoTokenised',true); end if;
    update public.billing_subscriptions set
      status=case when is_prepay then 'trialing' else 'active' end,
      gateway=i.gateway,
      -- Delayed payments must not shorten an already newer paid period.
      current_period_start=case when current_period_end is null or current_period_end <= i.period_end then i.period_start else current_period_start end,
      current_period_end=case when current_period_end is null or current_period_end <= i.period_end then i.period_end else current_period_end end,
      grace_until=null,switch_deadline=null,last_payment_at=v_now,metadata=v_sub_metadata,
      dpo_last_reference=case when is_dpo then i.reference else dpo_last_reference end,
      dpo_last_transaction_token=case when is_dpo then p_transaction_token else dpo_last_transaction_token end,
      dpo_customer_email=case when is_dpo then coalesce(p_email,i.metadata#>>'{dpo,email}',dpo_customer_email) else dpo_customer_email end,
      dpo_subscription_token=case when p_wallet_subscription is not null then p_wallet_subscription else dpo_subscription_token end,
      dpo_customer_token=case when p_wallet_customer is not null then p_wallet_customer else dpo_customer_token end,
      dpo_tokenised_at=case when p_wallet_subscription is not null then v_now else dpo_tokenised_at end,
      paynow_last_reference=case when not is_dpo then i.reference else paynow_last_reference end
      where organization_id=p_org;
  end if;
  return 'applied';
end $$;
revoke all on function public.settle_verified_billing_invoice(uuid,uuid,text,text,numeric,timestamptz,timestamptz,text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.settle_verified_billing_invoice(uuid,uuid,text,text,numeric,timestamptz,timestamptz,text,text,text,text,text,text,text) to service_role;
