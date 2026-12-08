-- Permission-checked SECURITY DEFINER routines must also lose business access
-- while a company is inactive. Company controls deliberately authenticate via
-- direct membership lookup, so its admins can still reactivate/export/delete.
create or replace function public.app_role(p_org uuid)
returns text language sql stable security definer set search_path=public,pg_temp as $$
 select role from public.memberships
 where user_id=auth.uid() and organization_id=p_org
 and public.company_is_active(p_org) limit 1;
$$;
