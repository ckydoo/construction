-- Exported unchanged from the live migration history: 202610150001 m1_roles_schemas_gateway.
-- M1-002A foundation: roles, schemas, extensions, gateway claim adapter.
create extension if not exists pgcrypto with schema extensions;
create extension if not exists citext with schema extensions;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='m1_security_owner') then create role m1_security_owner nologin nobypassrls nocreatedb nocreaterole noinherit; end if;
  if not exists (select 1 from pg_roles where rolname='m1_platform_owner') then create role m1_platform_owner nologin nobypassrls nocreatedb nocreaterole noinherit; end if;
  if not exists (select 1 from pg_roles where rolname='m1_iam_owner') then create role m1_iam_owner nologin nobypassrls nocreatedb nocreaterole noinherit; end if;
end $$;
grant m1_security_owner,m1_platform_owner,m1_iam_owner to postgres;
create schema security authorization m1_security_owner;
create schema platform authorization m1_platform_owner;
create schema iam authorization m1_iam_owner;
create schema rpc_private authorization m1_iam_owner;
revoke all on schema security,platform,iam,rpc_private from public,anon,authenticated;
grant usage on schema rpc_private to authenticated;
create or replace function security.gateway_uid() returns uuid
language sql security definer stable set search_path=''
as $$ select auth.uid() $$;
create or replace function security.gateway_jwt() returns jsonb
language sql security definer stable set search_path=''
as $$ select auth.jwt() $$;
alter function security.gateway_uid() owner to postgres;
alter function security.gateway_jwt() owner to postgres;
revoke all on function security.gateway_uid(),security.gateway_jwt() from public,anon,authenticated;
grant execute on function security.gateway_uid(),security.gateway_jwt() to m1_security_owner,m1_platform_owner,m1_iam_owner;
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role m1_security_owner revoke execute on functions from public;
alter default privileges for role m1_platform_owner revoke execute on functions from public;
alter default privileges for role m1_iam_owner revoke execute on functions from public;
alter default privileges for role m1_platform_owner in schema platform revoke all on tables from public,anon,authenticated;
alter default privileges for role m1_iam_owner in schema iam revoke all on tables from public,anon,authenticated;
revoke m1_security_owner,m1_platform_owner,m1_iam_owner from postgres;
