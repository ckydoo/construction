-- Gated Dodo provider-state observations. Requires preceding staged migrations;
-- do not deploy or enable until checkout and fence reconciliation are complete.
-- A provider subscription status is never proof of a successful payment.
create function public.observe_verified_dodo_subscription(
 p_org uuid,p_attempt uuid,p_subscription text,p_product text,p_status text,
 p_cancel_at_period_end boolean,p_next_billing_at timestamptz
) returns text language plpgsql security definer set search_path=pg_catalog,public as $$
declare s public.billing_subscriptions%rowtype; a public.dodo_checkout_attempts%rowtype; i public.billing_invoices%rowtype; v_now timestamptz:=now();
begin
 if p_org is null or p_attempt is null or p_subscription is null or p_product is null or p_status is null
   or p_status not in ('pending','active','on_hold','past_due','paused','cancelled','failed','expired')
   or p_cancel_at_period_end is null then raise exception 'invalid Dodo subscription observation'; end if;
 select * into s from public.billing_subscriptions where organization_id=p_org for update;
 if not found then raise exception 'subscription missing'; end if;
 select * into a from public.dodo_checkout_attempts where id=p_attempt and organization_id=p_org and environment='live' for update;
 if not found or a.state not in ('session_open','active') or a.product_id<>p_product
   or a.subscription_id is null or a.subscription_id<>p_subscription then raise exception 'Dodo subscription mismatch'; end if;
 if s.gateway<>'dodo' then raise exception 'Dodo is not the current billing rail'; end if;
 update public.dodo_checkout_attempts set provider_status=p_status,cancel_at_period_end=p_cancel_at_period_end,
   next_billing_at=p_next_billing_at,updated_at=v_now where id=p_attempt;
 if p_cancel_at_period_end then
   update public.billing_subscriptions set cancelled_at=coalesce(cancelled_at,v_now),
      metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('cancelAtPeriodEnd',true) where organization_id=p_org;
 end if;
 if p_status in ('past_due','on_hold','failed') and s.cancelled_at is null then
   -- Ignore a failure while an already paid period still covers the customer.
   if s.current_period_end is null or s.current_period_end<=v_now then
     select bi.* into i from public.dodo_billing_periods dp join public.billing_invoices bi on bi.id=dp.invoice_id
       where dp.attempt_id=p_attempt and bi.organization_id=p_org and bi.status in ('pending','failed')
         and bi.due_at<=v_now order by bi.due_at limit 1 for update of bi;
     if found then
       update public.billing_subscriptions set status=case when i.due_at+interval '3 days'<=v_now then 'locked' else 'past_due' end,
        grace_until=case when i.due_at+interval '3 days'<=v_now then null else i.due_at+interval '3 days' end
        where organization_id=p_org;
     end if;
   end if;
 elsif p_status in ('cancelled','expired') then
   -- Never delete business data or shorten an already-paid period.
   update public.billing_subscriptions set cancelled_at=coalesce(cancelled_at,v_now),
      status=case when current_period_end is null or current_period_end<=v_now then 'cancelled' else status end,
      metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('dodoTerminalStatus',p_status)
    where organization_id=p_org;
 end if;
 return 'observed';
end $$;
revoke all on function public.observe_verified_dodo_subscription(uuid,uuid,text,text,text,boolean,timestamptz) from public,anon,authenticated;
grant execute on function public.observe_verified_dodo_subscription(uuid,uuid,text,text,text,boolean,timestamptz) to service_role;
