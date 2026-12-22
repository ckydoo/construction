-- Client and subcontractor logins must not be able to read the builder's own
-- figures (approved budget, proposed cost, cost to date) from the database.
-- Row rules cannot hide part of a row, so outside logins lose direct access to
-- job rows and read them through app_portal_records, which removes the figures.
-- Owners and staff are unaffected. No table or data changes.
-- To undo: restore the records_select policy without its last condition, then
-- drop function app_portal_records(uuid) and app_portal_hidden_keys(text).

-- Mirrors PRIVATE_FIELDS in src/lib/portal.ts.
create or replace function public.app_portal_hidden_keys(p_role text)
returns text[] language sql immutable set search_path = public, pg_temp as $$
  select case p_role
    when 'CLIENT_EXTERNAL' then array['budget','costToDate','proposedEstimateCost']
    when 'SUBCONTRACTOR_EXTERNAL' then array['budget','costToDate','proposedEstimateCost','contractValue','fundedAmount','remainingToFund']
  end
$$;

create or replace function public.app_portal_records(p_org uuid)
returns setof public.records
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare hidden text[]; x public.records;
begin
  -- Same checks as the select policies on records, because this bypasses them.
  if p_org is null or not (p_org = any(public.app_org_ids())) or not public.company_is_active(p_org) then return; end if;
  hidden := public.app_portal_hidden_keys(public.app_role(p_org));
  if hidden is null then return; end if; -- outside logins only
  for x in select * from public.records t
    where t.organization_id = p_org
      and public.app_can_read(p_org, t.resource)
      and public.app_visible_record(p_org, t.resource, t.id, t.project_id, t.data)
  loop
    if x.resource = 'projects' then
      x.data := x.data - hidden;
      -- Searching must not reveal a hidden figure either.
      x.search_text := lower(concat_ws(' ', x.title, x.number, x.data::text));
    end if;
    return next x;
  end loop;
end;
$$;
revoke all on function public.app_portal_records(uuid) from public, anon;
grant execute on function public.app_portal_records(uuid) to authenticated;

alter policy records_select on public.records using (
  organization_id = any (public.app_org_ids())
  and public.app_can_read(organization_id, resource)
  and public.app_visible_record(organization_id, resource, id, project_id, data)
  and (resource <> 'projects' or public.app_portal_hidden_keys(public.app_role(organization_id)) is null)
);
