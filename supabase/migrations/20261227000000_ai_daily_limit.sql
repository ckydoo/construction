-- Myla Assistant is now a conversation, so 20 AI requests a day per company is
-- too few. One question counts once, however many lookups it needs.
-- To undo, run the function from 20261118000100_ai_quotation_limits.sql again.
create or replace function public.reserve_ai_quotation(p_org uuid, p_user uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not exists (select 1 from public.memberships where organization_id=p_org and user_id=p_user) then
    return false;
  end if;
  insert into public.ai_quotation_usage as usage (organization_id, usage_day, requests)
  values (p_org, (now() at time zone 'UTC')::date, 1)
  on conflict (organization_id, usage_day) do update set requests = usage.requests + 1
  where usage.requests < 200
  returning requests into n;
  return n is not null;
end;
$$;
revoke all on function public.reserve_ai_quotation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.reserve_ai_quotation(uuid, uuid) to service_role;
