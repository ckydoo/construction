-- Gated preparation only; do not deploy independently of the full billing rollout.
-- Provider observations must be fetched and verified by trusted server code.
alter table public.dodo_checkout_attempts add column checkout_guard_id uuid references public.billing_checkout_guards(id) on delete restrict;
create unique index dodo_checkout_attempts_guard_key on public.dodo_checkout_attempts(checkout_guard_id) where checkout_guard_id is not null;

create function public.resolve_verified_dodo_guard(
 p_org uuid,p_guard uuid,p_attempt uuid,p_subscription text,p_status text,p_successful_payments text[]
) returns text language plpgsql security definer set search_path=pg_catalog,public as $$
declare s public.billing_subscriptions%rowtype; a public.dodo_checkout_attempts%rowtype; g public.billing_checkout_guards%rowtype;
begin
 if p_org is null or p_guard is null or p_attempt is null or p_subscription is null
   or p_status is null or p_status not in ('cancelled','expired') or p_successful_payments is null then
   raise exception 'invalid reconciliation';
 end if;
 perform 1 from unnest(p_successful_payments) x where x is null or x !~ '^pay_[A-Za-z0-9_-]{1,190}$';
 if found then raise exception 'invalid payment list'; end if;
 if cardinality(p_successful_payments)<>(select count(distinct x) from unnest(p_successful_payments) x) then raise exception 'duplicate payment identity'; end if;
 select * into s from public.billing_subscriptions where organization_id=p_org for update;
 if not found then raise exception 'subscription missing'; end if;
 select * into a from public.dodo_checkout_attempts where id=p_attempt and organization_id=p_org and environment='live' for update;
 if not found or a.subscription_id is distinct from p_subscription or a.checkout_guard_id is distinct from p_guard then raise exception 'attempt binding mismatch'; end if;
 select * into g from public.billing_checkout_guards where id=p_guard and organization_id=p_org for update;
 if not found or g.gateway<>'dodo' then raise exception 'guard binding mismatch'; end if;
 if g.state='resolved' and a.state='closed' and g.resolution='dodo_terminal_reconciled' then return 'duplicate'; end if;
 if g.state not in ('open','unknown') or a.state not in ('session_open','active') then raise exception 'unresolved checkout'; end if;
 if s.current_period_end is not null and s.current_period_end>now() then raise exception 'paid period remains active'; end if;
 if not exists(select 1 from public.dodo_billing_periods dp where dp.attempt_id=p_attempt and dp.invoice_id=g.invoice_id)
   then raise exception 'guard invoice binding mismatch'; end if;
 -- Both the complete provider snapshot and the persisted claims must agree.
 if exists(select 1 from unnest(p_successful_payments) p where not exists (
   select 1 from public.dodo_payment_claims c where c.environment='live' and c.attempt_id=p_attempt and c.payment_id=p))
 or exists(select 1 from public.dodo_payment_claims c where c.environment='live' and c.attempt_id=p_attempt
   and not (c.payment_id=any(p_successful_payments))) then raise exception 'payment claims incomplete'; end if;
 if exists(select 1 from public.dodo_billing_periods dp join public.billing_invoices i on i.id=dp.invoice_id
   where dp.attempt_id=p_attempt and i.status in ('pending','failed')) then raise exception 'outstanding invoice requires review'; end if;
 if s.gateway='dodo' then
   update public.billing_subscriptions set status='cancelled',cancelled_at=coalesce(cancelled_at,now()),
     metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('dodoTerminalStatus',p_status) where organization_id=p_org;
 end if;
 update public.dodo_checkout_attempts set state='closed',provider_status=p_status,updated_at=now() where id=p_attempt;
 update public.billing_checkout_guards set state='resolved',resolution='dodo_terminal_reconciled',version=version+1,updated_at=now() where id=p_guard;
 return 'resolved';
end $$;
revoke all on function public.resolve_verified_dodo_guard(uuid,uuid,uuid,text,text,text[]) from public,anon,authenticated;
grant execute on function public.resolve_verified_dodo_guard(uuid,uuid,uuid,text,text,text[]) to service_role;
