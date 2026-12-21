-- Exported unchanged from the live migration history: 202610150003 m1_authorization_rpc.
-- M1-002A foundation: live authorization helpers and read-only public RPCs.
grant m1_security_owner,m1_platform_owner,m1_iam_owner to postgres;
create or replace function security.current_user_id() returns uuid
language sql security definer stable set search_path=''
as $$ select security.gateway_uid() $$;
alter function security.current_user_id() owner to m1_security_owner;
create or replace function security.active_membership_id(p_tenant_id uuid) returns uuid
language sql security definer stable set search_path=''
as $$
  select m.id from iam.memberships m
  join iam.identity_refs i on i.user_id=m.user_id
  join platform.tenants t on t.id=m.tenant_id
  where m.tenant_id=p_tenant_id and m.user_id=security.gateway_uid()
    and m.state='active' and i.identity_state='active' and t.lifecycle_state='active'
$$;
alter function security.active_membership_id(uuid) owner to m1_security_owner;
create or replace function security.has_permission(p_tenant_id uuid,p_permission text) returns boolean
language sql security definer stable set search_path=''
as $$
  select security.active_membership_id(p_tenant_id) is not null and exists(
    select 1 from iam.membership_roles mr
    join iam.roles r on (r.tenant_id,r.id)=(mr.tenant_id,mr.role_id)
    join iam.role_permissions rp on (rp.tenant_id,rp.role_id)=(r.tenant_id,r.id)
    join iam.permissions p on p.key=rp.permission_key
    where mr.tenant_id=p_tenant_id
      and mr.membership_id=security.active_membership_id(p_tenant_id)
      and r.state='active' and rp.permission_key=p_permission and p.retired_at is null
  )
$$;
alter function security.has_permission(uuid,text) owner to m1_security_owner;
revoke all on function security.current_user_id(),security.active_membership_id(uuid),security.has_permission(uuid,text) from public,anon,authenticated;
grant execute on function security.current_user_id(),security.active_membership_id(uuid),security.has_permission(uuid,text) to m1_iam_owner,m1_platform_owner;
create or replace function rpc_private.list_my_tenants()
returns table(tenant_id uuid,slug text,display_name text,lifecycle_state text,membership_id uuid)
language sql security definer stable set search_path=''
as $$
  select t.id,t.slug::text,t.display_name,t.lifecycle_state,m.id
  from iam.memberships m join platform.tenants t on t.id=m.tenant_id
  join iam.identity_refs i on i.user_id=m.user_id
  where m.user_id=security.gateway_uid() and m.state='active'
    and i.identity_state='active' and t.lifecycle_state='active'
  order by t.display_name,t.id
$$;
alter function rpc_private.list_my_tenants() owner to m1_iam_owner;
create or replace function rpc_private.get_tenant_context(p_tenant_id uuid)
returns jsonb language plpgsql security definer stable set search_path=''
as $$
declare v_membership uuid; v_result jsonb;
begin
  v_membership:=security.active_membership_id(p_tenant_id);
  if v_membership is null then raise exception 'not authorized' using errcode='42501'; end if;
  select jsonb_build_object(
    'tenant_id',t.id,'slug',t.slug::text,'display_name',t.display_name,
    'lifecycle_state',t.lifecycle_state,'membership_id',v_membership,
    'permissions',coalesce((select jsonb_agg(distinct rp.permission_key order by rp.permission_key)
      from iam.membership_roles mr join iam.roles r on (r.tenant_id,r.id)=(mr.tenant_id,mr.role_id)
      join iam.role_permissions rp on (rp.tenant_id,rp.role_id)=(r.tenant_id,r.id)
      join iam.permissions p on p.key=rp.permission_key and p.retired_at is null
      where mr.tenant_id=p_tenant_id and mr.membership_id=v_membership and r.state='active'),'[]'::jsonb)
  ) into v_result from platform.tenants t where t.id=p_tenant_id;
  return v_result;
end $$;
alter function rpc_private.get_tenant_context(uuid) owner to m1_iam_owner;
revoke all on all functions in schema rpc_private from public,anon,authenticated;
grant execute on function rpc_private.list_my_tenants(),rpc_private.get_tenant_context(uuid) to authenticated;
create or replace function public.m1_list_my_tenants()
returns table(tenant_id uuid,slug text,display_name text,lifecycle_state text,membership_id uuid)
language sql security invoker stable set search_path=''
as $$ select * from rpc_private.list_my_tenants() $$;
create or replace function public.m1_get_tenant_context(p_tenant_id uuid)
returns jsonb language sql security invoker stable set search_path=''
as $$ select rpc_private.get_tenant_context(p_tenant_id) $$;
revoke all on function public.m1_list_my_tenants(),public.m1_get_tenant_context(uuid) from public,anon;
grant execute on function public.m1_list_my_tenants(),public.m1_get_tenant_context(uuid) to authenticated;
revoke m1_security_owner,m1_platform_owner,m1_iam_owner from postgres;
