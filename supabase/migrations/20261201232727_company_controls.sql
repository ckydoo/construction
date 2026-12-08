-- Company lifecycle only. Does not grant permissions on iam/tenant_config,
-- remove Auth users, or apply any of the held form-validation migrations.
create table public.company_lifecycle (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  state text not null check (state in ('active','deactivated','deleting')),
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default now(),
  cleanup_token uuid not null default gen_random_uuid()
);
alter table public.company_lifecycle enable row level security;
revoke all on public.company_lifecycle from public, anon, authenticated;
grant select,insert,update,delete on public.company_lifecycle to service_role;

create table public.company_lifecycle_events (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null,
 actor_id uuid references auth.users(id) on delete set null,
 action text not null,
 occurred_at timestamptz not null default now()
);
alter table public.company_lifecycle_events enable row level security;
revoke all on public.company_lifecycle_events from public,anon,authenticated;
grant select on public.company_lifecycle_events to service_role;

create function public.company_is_active(p_org uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select not exists(select 1 from public.company_lifecycle where organization_id=p_org and state<>'active');
$$;
revoke all on function public.company_is_active(uuid) from public;
grant execute on function public.company_is_active(uuid) to authenticated,service_role;

-- Independently enforced for ordinary SQL/PostgREST and SECURITY DEFINER RPC
-- writes. Only the deletion RPC knows the private, per-company cleanup token.
create function public.company_write_guard() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid; v_token uuid; v_state text;
begin
 v_org:=case when tg_op='DELETE' then (to_jsonb(old)->>'organization_id')::uuid else (to_jsonb(new)->>'organization_id')::uuid end;
 if tg_table_name='organizations' then v_org:=case when tg_op='DELETE' then old.id else new.id end; end if;
 perform 1 from public.organizations where id=v_org for key share;
 select state,cleanup_token into v_state,v_token from public.company_lifecycle where organization_id=v_org;
 if tg_table_name='organizations' and tg_op='DELETE' and (v_state is distinct from 'deleting' or current_setting('myla.company_cleanup_token',true) is distinct from v_token::text) then
  raise exception 'Use confirmed company deletion in Settings' using errcode='42501';
 end if;
 if v_state in ('deactivated','deleting') and current_setting('myla.company_cleanup_token',true) is distinct from v_token::text then
  raise exception 'Company is deactivated; reactivate it before changing data' using errcode='55000';
 end if;
 if tg_op='UPDATE' and to_jsonb(new)->>'organization_id' is not null and to_jsonb(old)->>'organization_id' is distinct from to_jsonb(new)->>'organization_id' then
  raise exception 'Moving rows between companies is not allowed' using errcode='42501';
 end if;
 if tg_op='DELETE' then return old; end if; return new;
end $$;

-- Billing remains operational: deactivation is NOT subscription cancellation.
-- Membership and org SELECT remain available for session/workspace resolution.
do $$ declare t record; begin
 for t in select distinct table_name from information_schema.columns where table_schema='public' and column_name='organization_id'
 and table_name not in ('company_lifecycle','billing_events','billing_invoices','billing_plan_changes','billing_subscriptions','organization_billing_overrides') loop
  execute format('create trigger company_write_guard before insert or update or delete on public.%I for each row execute function public.company_write_guard()',t.table_name);
  if t.table_name<>'memberships' then
   execute format('create policy company_active_read on public.%I as restrictive for select to authenticated using (public.company_is_active(organization_id))',t.table_name);
  end if;
 end loop;
end $$;
create trigger company_write_guard before update or delete on public.organizations for each row execute function public.company_write_guard();
create policy company_active_storage on storage.objects as restrictive for all to authenticated
 using (case when bucket_id='buildops-documents' then public.company_is_active((split_part(name,'/',1))::uuid) else true end)
 with check (case when bucket_id='buildops-documents' then public.company_is_active((split_part(name,'/',1))::uuid) else true end);

-- Also reject uploads using URLs minted before deactivation. Storage deletion
-- remains available to the trusted cleanup API, never metadata-only SQL cleanup.
create function public.company_storage_write_guard() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid;
begin
 if new.bucket_id='buildops-documents' then
  v_org:=split_part(new.name,'/',1)::uuid;
  perform 1 from public.organizations where id=v_org for key share;
  if not found or not public.company_is_active(v_org) then raise exception 'Company uploads are disabled' using errcode='55000'; end if;
 end if;
 return new;
end $$;
create trigger company_storage_write_guard before insert or update on storage.objects for each row execute function public.company_storage_write_guard();

create function public.company_control(p_slug text,p_action text default 'status',p_confirmation text default '') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare o public.organizations; v_role text; v_state text; v_token uuid;
begin
 if auth.uid() is null then raise exception 'Sign in to manage a company' using errcode='42501'; end if;
 select * into o from public.organizations where slug=p_slug for update;
 if o.id is null then raise exception 'Company not found or access denied' using errcode='42501'; end if;
 select role into v_role from public.memberships where organization_id=o.id and user_id=auth.uid() for update;
 if v_role is null or v_role not in ('OWNER','ADMIN') then raise exception 'Only company Owners and Admins can manage this company' using errcode='42501'; end if;
 select state,cleanup_token into v_state,v_token from public.company_lifecycle where organization_id=o.id;
 v_state:=coalesce(v_state,'active');
 if p_action='status' then return jsonb_build_object('id',o.id,'slug',o.slug,'name',o.name,'state',v_state,'revision',(select changed_at from public.company_lifecycle where organization_id=o.id)); end if;
 if p_confirmation is distinct from o.slug then raise exception 'Type the exact company identifier to confirm' using errcode='22023'; end if;
 if p_action not in ('deactivate','reactivate','delete','finish_delete') then raise exception 'Invalid company action' using errcode='22023'; end if;
 if v_state='deleting' and p_action in ('deactivate','reactivate') then raise exception 'Deletion has started; retry deletion or contact support' using errcode='55000'; end if;
 if p_action in ('delete','finish_delete') then
  if v_state='active' then raise exception 'Deactivate and export the company before deletion' using errcode='55000'; end if;
  -- Never silently discard subscription obligations or settled billing history.
  perform 1 from public.billing_subscriptions where organization_id=o.id for update;
  if exists(select 1 from public.wallets where organization_id=o.id and balance_cents<>0) then raise exception 'Settle client wallet balances before permanent deletion' using errcode='55000'; end if;
  if exists(select 1 from public.attachments where organization_id=o.id and not starts_with(stored_name,o.id::text||'/')) then raise exception 'File ownership requires support review before deletion' using errcode='55000'; end if;
  if exists(select 1 from public.billing_subscriptions where organization_id=o.id and (status in ('active','past_due','grace','switch_pending') or nullif(stripe_subscription_id,'') is not null or nullif(dpo_subscription_token,'') is not null))
  or exists(select 1 from public.billing_invoices where organization_id=o.id and (paid_at is not null or status='paid')) then
   raise exception 'Billing history or an ongoing subscription requires support review before permanent deletion. Deactivation does not cancel billing.' using errcode='55000';
  end if;
 end if;
 if p_action='finish_delete' then
  if v_state<>'deleting' then raise exception 'Deletion has not started' using errcode='55000'; end if;
  if exists(select 1 from storage.objects where bucket_id='buildops-documents' and starts_with(name,o.id::text||'/')) then raise exception 'Uploaded files remain; retry cleanup' using errcode='55000'; end if;
  perform set_config('myla.company_cleanup_token',v_token::text,true);
  delete from public.receipt_allocation_lines where organization_id=o.id;
  delete from public.receipt_allocation_batches where organization_id=o.id;
  delete from public.receipt_creation_requests where organization_id=o.id;
  delete from public.receipt_reversal_requests where organization_id=o.id;
  delete from public.receipt_invoice_baselines where organization_id=o.id;
  delete from public.organizations where id=o.id;
  insert into public.company_lifecycle_events(company_id,actor_id,action) values(o.id,auth.uid(),'deleted');
  return jsonb_build_object('deleted',true);
 end if;
 insert into public.company_lifecycle_events(company_id,actor_id,action) values(o.id,auth.uid(),p_action);
 v_state:=case p_action when 'deactivate' then 'deactivated' when 'reactivate' then 'active' else 'deleting' end;
 insert into public.company_lifecycle(organization_id,state,changed_by) values(o.id,v_state,auth.uid())
 on conflict(organization_id) do update set state=excluded.state,changed_by=excluded.changed_by,changed_at=now();
 return jsonb_build_object('id',o.id,'slug',o.slug,'name',o.name,'state',v_state);
end $$;
revoke all on function public.company_control(text,text,text) from public,anon;
grant execute on function public.company_control(text,text,text) to authenticated;

-- Permit last-owner removal ONLY during the fully authorized company deletion.
-- Other membership removals/demotions retain the existing invariant.
create or replace function public.app_protect_last_owner() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare n integer;
begin
 if tg_op='DELETE' then
  if not exists(select 1 from public.organizations where id=old.organization_id) then return old; end if;
  if old.role='OWNER' then
   select count(*) into n from public.memberships where organization_id=old.organization_id and role='OWNER';
   if n<=1 then raise exception 'The workspace must keep at least one owner'; end if;
  end if;
  return old;
 end if;
 if tg_op='UPDATE' and old.role='OWNER' and new.role<>'OWNER' then
  select count(*) into n from public.memberships where organization_id=old.organization_id and role='OWNER';
  if n<=1 then raise exception 'The workspace must keep at least one owner'; end if;
 end if;
 return new;
end $$;
