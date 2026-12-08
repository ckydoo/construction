-- LOCAL TEST FIXTURE ONLY: not a migration or a live-billing safeguard.
-- All checkout/charge/cancellation paths must participate before deployment.
-- Recovery and provider proof are deliberately responsibilities of a trusted
-- reconciler, not assertions made by the customer or webhook payload alone.
create table public.billing_rail_guard_fixture (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id),
  gateway text not null check (gateway in ('paynow','dodo','dpo')),
  state text not null check (state in ('initiating','unknown','checkout_open','mandate_active','cancelling','resolved')),
  version integer not null default 0 check (version >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- No expiry: a timeout may still have produced a live checkout or mandate.
create unique index billing_rail_guard_fixture_open_org
  on public.billing_rail_guard_fixture(organization_id) where state <> 'resolved';

create function public.billing_fixture_reserve_rail(p_id uuid,p_org uuid,p_gateway text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if p_id is null or p_org is null or p_gateway is null or p_gateway not in ('paynow','dodo','dpo') then
    raise exception 'invalid rail reservation';
  end if;
  insert into public.billing_rail_guard_fixture(id,organization_id,gateway,state)
    values(p_id,p_org,p_gateway,'initiating');
end $$;

-- CAS prevents a stale worker from releasing or overwriting a newer outcome.
-- 'resolved' requires authoritative verification outside this fixture that the
-- checkout cannot be paid and any recurring mandate can no longer charge.
create function public.billing_fixture_transition_rail(p_id uuid,p_version integer,p_from text,p_to text)
returns integer language plpgsql security definer set search_path=pg_catalog,public as $$
declare next_version integer;
begin
  if p_id is null or p_version is null or p_from is null or p_to is null or not (
       (p_from='initiating' and p_to in ('unknown','checkout_open','mandate_active','resolved'))
    or (p_from='unknown' and p_to in ('checkout_open','mandate_active','cancelling','resolved'))
    or (p_from='checkout_open' and p_to in ('unknown','mandate_active','cancelling','resolved'))
    or (p_from='mandate_active' and p_to in ('unknown','cancelling'))
    or (p_from='cancelling' and p_to in ('unknown','mandate_active','resolved'))
  ) then raise exception 'invalid rail transition'; end if;
  update public.billing_rail_guard_fixture set state=p_to,version=version+1,updated_at=now()
    where id=p_id and version=p_version and state=p_from returning version into next_version;
  if not found then raise exception 'stale rail transition'; end if;
  return next_version;
end $$;
revoke all on public.billing_rail_guard_fixture from public, anon, authenticated;
alter table public.billing_rail_guard_fixture enable row level security;
revoke all on function public.billing_fixture_reserve_rail(uuid,uuid,text) from public, anon, authenticated;
revoke all on function public.billing_fixture_transition_rail(uuid,integer,text,text) from public, anon, authenticated;
grant execute on function public.billing_fixture_reserve_rail(uuid,uuid,text) to service_role;
grant execute on function public.billing_fixture_transition_rail(uuid,integer,text,text) to service_role;
