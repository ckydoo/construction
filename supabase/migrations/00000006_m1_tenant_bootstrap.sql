-- Exported unchanged from the live migration history: 202610150006 m1_tenant_bootstrap.
-- M1-002B: Tenant Bootstrap, Owner Creation, Operations Foundation, and Verified-Identity Gateway
grant m1_security_owner, m1_platform_owner, m1_iam_owner to postgres;
-- 1. Operations module role and schema
do $$ begin
  if not exists (select 1 from pg_roles where rolname='m1_operations_owner') then
    create role m1_operations_owner nologin nobypassrls nocreatedb nocreaterole noinherit;
  end if;
end $$;
grant m1_operations_owner to postgres;
create schema if not exists operations authorization m1_operations_owner;
revoke all on schema operations from public, anon, authenticated;
-- 2. Audit Events Table (Append-only)
create table operations.audit_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references platform.tenants(id) on update restrict on delete restrict,
  scope text not null check (scope in ('tenant','platform')),
  occurred_at timestamptz not null default clock_timestamp(),
  actor_user_id uuid not null,
  actor_membership_id uuid,
  request_id uuid not null,
  correlation_id uuid not null,
  action text not null,
  target_type text not null,
  target_id text not null,
  outcome text not null check (outcome in ('succeeded','denied','failed')),
  reason_code text,
  details jsonb not null default '{}'::jsonb
);
alter table operations.audit_events owner to m1_operations_owner;
create index audit_events_tenant_occurred_idx on operations.audit_events(tenant_id, occurred_at desc, id);
create index audit_events_actor_occurred_idx on operations.audit_events(actor_user_id, occurred_at desc);
create index audit_events_request_idx on operations.audit_events(request_id);
alter table operations.audit_events enable row level security;
alter table operations.audit_events force row level security;
-- Immutability trigger on audit events (prevents UPDATE, DELETE, TRUNCATE)
create or replace function operations.audit_events_immutable()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  raise exception 'audit events are append-only: update, delete, and truncate are prohibited' using errcode = '42501';
end;
$$;
alter function operations.audit_events_immutable() owner to m1_operations_owner;
create trigger audit_events_no_update_delete
before update or delete on operations.audit_events
for each row execute function operations.audit_events_immutable();
create trigger audit_events_no_truncate
before truncate on operations.audit_events
for each statement execute function operations.audit_events_immutable();
-- 3. Outbox Events Table
create table operations.outbox_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references platform.tenants(id) on update restrict on delete restrict,
  aggregate_type text not null,
  aggregate_id text not null,
  event_type text not null,
  event_version integer not null check (event_version > 0),
  payload jsonb not null,
  occurred_at timestamptz not null default clock_timestamp(),
  available_at timestamptz not null default clock_timestamp(),
  delivered_at timestamptz,
  request_id uuid not null
);
alter table operations.outbox_events owner to m1_operations_owner;
create index outbox_events_undelivered_idx on operations.outbox_events(available_at, id) where delivered_at is null;
create index outbox_events_tenant_idx on operations.outbox_events(tenant_id, occurred_at desc);
alter table operations.outbox_events enable row level security;
alter table operations.outbox_events force row level security;
-- 4. Idempotency Records Table
create table operations.idempotency_records (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('tenant','platform')),
  actor_user_id uuid not null,
  operation_key text not null,
  idempotency_key text not null,
  request_fingerprint bytea not null,
  state text not null check (state in ('in_progress','completed','failed_retryable','failed_final')),
  locked_until timestamptz not null,
  response_status smallint check (response_status between 100 and 599),
  response_body jsonb,
  tenant_id uuid references platform.tenants(id) on update restrict on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  version bigint not null default 1 check (version > 0),
  unique (scope, actor_user_id, operation_key, idempotency_key)
);
alter table operations.idempotency_records owner to m1_operations_owner;
create index idempotency_records_state_lock_idx on operations.idempotency_records(state, locked_until);
create index idempotency_records_expires_idx on operations.idempotency_records(expires_at);
alter table operations.idempotency_records enable row level security;
alter table operations.idempotency_records force row level security;
-- 5. Cross-module grants and scoped RLS policies
grant usage on schema operations to m1_iam_owner;
grant select, insert on operations.audit_events to m1_iam_owner;
grant select, insert on operations.outbox_events to m1_iam_owner;
grant select, insert, update on operations.idempotency_records to m1_iam_owner;
create policy iam_owner_audit_insert on operations.audit_events
for insert to m1_iam_owner
with check (actor_user_id = security.gateway_uid() and scope in ('tenant', 'platform'));
create policy iam_owner_outbox_insert on operations.outbox_events
for insert to m1_iam_owner
with check (aggregate_type = 'tenant' and event_type = 'tenant.created');
create policy iam_owner_idempotency_select on operations.idempotency_records
for select to m1_iam_owner
using (actor_user_id = security.gateway_uid());
create policy iam_owner_idempotency_insert on operations.idempotency_records
for insert to m1_iam_owner
with check (actor_user_id = security.gateway_uid() and scope = 'tenant');
create policy iam_owner_idempotency_update on operations.idempotency_records
for update to m1_iam_owner
using (actor_user_id = security.gateway_uid())
with check (actor_user_id = security.gateway_uid());
grant insert on platform.tenants to m1_iam_owner;
create policy iam_owner_tenants_insert on platform.tenants
for insert to m1_iam_owner
with check (created_by = security.gateway_uid() and lifecycle_state = 'active');
-- 6. PostgreSQL-owned gateway verified identity proxy
create or replace function security.gateway_verified_identity()
returns table(user_id uuid, email text, email_verified_at timestamptz)
language sql security definer stable set search_path=''
as $$
  select u.id, u.email::text, u.email_confirmed_at
  from auth.users u
  where u.id = auth.uid()
    and u.email_confirmed_at is not null
    and (u.banned_until is null or u.banned_until <= clock_timestamp())
    and u.deleted_at is null
    and not coalesce(u.is_anonymous, false);
$$;
alter function security.gateway_verified_identity() owner to postgres;
revoke all on function security.gateway_verified_identity() from public, anon, authenticated;
grant execute on function security.gateway_verified_identity() to m1_iam_owner;
-- 7. Private Bootstrap Implementation (SECURITY DEFINER, owned by m1_iam_owner)
create or replace function rpc_private.bootstrap_tenant(
  p_slug text,
  p_legal_name text,
  p_display_name text,
  p_country_code text,
  p_default_currency text,
  p_timezone text,
  p_idempotency_key text,
  p_request_id uuid,
  p_correlation_id uuid
) returns jsonb
language plpgsql security definer volatile set search_path=''
as $$
declare
  v_user record;
  v_fingerprint bytea;
  v_existing_idem record;
  v_tenant_id uuid;
  v_role_id uuid;
  v_membership_id uuid;
  v_result jsonb;
  v_slug text;
  v_legal_name text;
  v_display_name text;
  v_country_code text;
  v_default_currency text;
  v_timezone text;
begin
  -- 1. Validate caller identity via live database state in auth.users
  select * into v_user from security.gateway_verified_identity();
  if v_user.user_id is null then
    raise exception 'not authorized: email not verified or identity invalid' using errcode = '42501';
  end if;

  -- 2. Input sanitization and bounds checking
  v_slug := lower(btrim(p_slug));
  v_legal_name := btrim(p_legal_name);
  v_display_name := btrim(p_display_name);
  v_country_code := upper(btrim(p_country_code));
  v_default_currency := upper(btrim(p_default_currency));
  v_timezone := btrim(p_timezone);

  if p_idempotency_key is null or char_length(btrim(p_idempotency_key)) < 1 or char_length(p_idempotency_key) > 128 then
    raise exception 'invalid idempotency key' using errcode = '22023';
  end if;

  if p_request_id is null or p_correlation_id is null then
    raise exception 'request_id and correlation_id required' using errcode = '22023';
  end if;

  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,62}$' then
    raise exception 'invalid tenant slug format' using errcode = '23514';
  end if;

  if char_length(v_legal_name) < 1 or char_length(v_legal_name) > 200 then
    raise exception 'legal_name must be between 1 and 200 characters' using errcode = '23514';
  end if;

  if char_length(v_display_name) < 1 or char_length(v_display_name) > 120 then
    raise exception 'display_name must be between 1 and 120 characters' using errcode = '23514';
  end if;

  if v_country_code !~ '^[A-Z]{2}$' then
    raise exception 'invalid country code: ISO 2-character code required' using errcode = '23514';
  end if;

  if v_default_currency !~ '^[A-Z]{3}$' then
    raise exception 'invalid default currency: ISO 3-character code required' using errcode = '23514';
  end if;

  if char_length(v_timezone) < 1 or char_length(v_timezone) > 64 then
    raise exception 'timezone must be between 1 and 64 characters' using errcode = '23514';
  end if;

  -- Compute canonical request fingerprint (SHA-256)
  v_fingerprint := extensions.digest(
    jsonb_build_object(
      'slug', v_slug,
      'legal_name', v_legal_name,
      'display_name', v_display_name,
      'country_code', v_country_code,
      'default_currency', v_default_currency,
      'timezone', v_timezone
    )::text,
    'sha256'
  );

  -- 3. Idempotency evaluation with database unique constraint concurrency
  -- Check for committed existing record first (FOR UPDATE prevents concurrent race)
  select * into v_existing_idem
  from operations.idempotency_records
  where scope = 'tenant'
    and actor_user_id = v_user.user_id
    and operation_key = 'tenant.bootstrap'
    and idempotency_key = p_idempotency_key
  for update;

  if v_existing_idem.id is not null then
    if v_existing_idem.state = 'completed' then
      if v_existing_idem.request_fingerprint = v_fingerprint then
        -- Idempotent replay: return cached response with status 200
        perform set_config('response.status', '200', true);
        return v_existing_idem.response_body;
      else
        raise exception 'idempotency key reuse with different payload' using errcode = 'PT409';
      end if;
    elsif v_existing_idem.state = 'in_progress' and v_existing_idem.locked_until > clock_timestamp() then
      raise exception 'request currently in progress, please retry shortly' using errcode = 'PT409';
    end if;
  end if;

  -- Attempt to insert in_progress idempotency record if not present
  if v_existing_idem.id is null then
    begin
      insert into operations.idempotency_records (
        scope, actor_user_id, operation_key, idempotency_key, request_fingerprint,
        state, locked_until, expires_at, created_at, updated_at
      ) values (
        'tenant', v_user.user_id, 'tenant.bootstrap', p_idempotency_key, v_fingerprint,
        'in_progress', clock_timestamp() + interval '2 minutes', clock_timestamp() + interval '24 hours',
        clock_timestamp(), clock_timestamp()
      );
    exception when unique_violation then
      -- Another transaction committed in the interim: re-fetch and evaluate
      select * into v_existing_idem
      from operations.idempotency_records
      where scope = 'tenant'
        and actor_user_id = v_user.user_id
        and operation_key = 'tenant.bootstrap'
        and idempotency_key = p_idempotency_key;

      if v_existing_idem.state = 'completed' and v_existing_idem.request_fingerprint = v_fingerprint then
        perform set_config('response.status', '200', true);
        return v_existing_idem.response_body;
      elsif v_existing_idem.state = 'completed' then
        raise exception 'idempotency key reuse with different payload' using errcode = 'PT409';
      else
        raise exception 'request currently in progress, please retry shortly' using errcode = 'PT409';
      end if;
    end;
  else
    -- Reclaim expired in_progress lease
    update operations.idempotency_records
    set state = 'in_progress',
        request_fingerprint = v_fingerprint,
        locked_until = clock_timestamp() + interval '2 minutes',
        updated_at = clock_timestamp()
    where id = v_existing_idem.id;
  end if;

  -- 4. Sync/upsert identity reference
  insert into iam.identity_refs (user_id, email, email_verified_at, identity_state)
  values (v_user.user_id, v_user.email, v_user.email_verified_at, 'active')
  on conflict (user_id) do update set
    email = excluded.email,
    email_verified_at = excluded.email_verified_at,
    identity_state = 'active',
    last_synced_at = clock_timestamp();

  -- 5. Insert tenant (catches unique slug constraint)
  v_tenant_id := gen_random_uuid();
  begin
    insert into platform.tenants (
      id, slug, legal_name, display_name, country_code, default_currency, timezone,
      lifecycle_state, created_by, updated_by, state_changed_by
    ) values (
      v_tenant_id, v_slug::extensions.citext, v_legal_name, v_display_name, v_country_code, v_default_currency, v_timezone,
      'active', v_user.user_id, v_user.user_id, v_user.user_id
    );
  exception when unique_violation then
    raise exception 'tenant slug % is already taken' , v_slug using errcode = '23505';
  end;

  -- 6. Insert founding Owner role
  v_role_id := gen_random_uuid();
  insert into iam.roles (
    id, tenant_id, name, is_owner_role, is_system_managed, created_by, updated_by
  ) values (
    v_role_id, v_tenant_id, 'Owner'::extensions.citext, true, true, v_user.user_id, v_user.user_id
  );

  -- 7. Grant all tenant-assignable permissions to founding Owner role
  insert into iam.role_permissions (tenant_id, role_id, permission_key, created_by)
  select v_tenant_id, v_role_id, p.key, v_user.user_id
  from iam.permissions p
  where p.assignable_to_tenant_roles = true and p.retired_at is null;

  -- 8. Create founding owner membership
  v_membership_id := gen_random_uuid();
  insert into iam.memberships (
    id, tenant_id, user_id, state, created_by, updated_by, state_changed_by
  ) values (
    v_membership_id, v_tenant_id, v_user.user_id, 'active', v_user.user_id, v_user.user_id, v_user.user_id
  );

  insert into iam.membership_roles (tenant_id, membership_id, role_id, created_by)
  values (v_tenant_id, v_membership_id, v_role_id, v_user.user_id);

  -- 9. Composite result payload
  v_result := jsonb_build_object(
    'tenant_id', v_tenant_id,
    'slug', v_slug,
    'legal_name', v_legal_name,
    'display_name', v_display_name,
    'membership_id', v_membership_id,
    'role_id', v_role_id,
    'created_at', clock_timestamp()
  );

  -- 10. Record immutable audit event
  insert into operations.audit_events (
    tenant_id, scope, actor_user_id, actor_membership_id, request_id, correlation_id,
    action, target_type, target_id, outcome, details
  ) values (
    v_tenant_id, 'tenant', v_user.user_id, v_membership_id, p_request_id, p_correlation_id,
    'tenant.bootstrap', 'tenant', v_tenant_id::text, 'succeeded',
    jsonb_build_object('slug', v_slug, 'display_name', v_display_name)
  );

  -- 11. Record domain event in transactional outbox
  insert into operations.outbox_events (
    tenant_id, aggregate_type, aggregate_id, event_type, event_version, payload, request_id
  ) values (
    v_tenant_id, 'tenant', v_tenant_id::text, 'tenant.created', 1, v_result, p_request_id
  );

  -- 12. Finalize idempotency record state
  update operations.idempotency_records
  set state = 'completed',
      tenant_id = v_tenant_id,
      response_status = 201,
      response_body = v_result,
      updated_at = clock_timestamp()
  where scope = 'tenant'
    and actor_user_id = v_user.user_id
    and operation_key = 'tenant.bootstrap'
    and idempotency_key = p_idempotency_key;

  perform set_config('response.status', '201', true);
  return v_result;
end;
$$;
alter function rpc_private.bootstrap_tenant(text,text,text,text,text,text,text,uuid,uuid) owner to m1_iam_owner;
revoke all on function rpc_private.bootstrap_tenant(text,text,text,text,text,text,text,uuid,uuid) from public, anon, authenticated;
grant execute on function rpc_private.bootstrap_tenant(text,text,text,text,text,text,text,uuid,uuid) to authenticated;
-- 8. Public Invoker Wrapper (SECURITY INVOKER, owned by postgres)
create or replace function public.m1_bootstrap_tenant(
  p_slug text,
  p_legal_name text,
  p_display_name text,
  p_country_code text,
  p_default_currency text,
  p_timezone text,
  p_idempotency_key text,
  p_request_id uuid,
  p_correlation_id uuid
) returns jsonb
language sql security invoker volatile set search_path=''
as $$
  select rpc_private.bootstrap_tenant(
    p_slug, p_legal_name, p_display_name, p_country_code, p_default_currency,
    p_timezone, p_idempotency_key, p_request_id, p_correlation_id
  );
$$;
revoke all on function public.m1_bootstrap_tenant(text,text,text,text,text,text,text,uuid,uuid) from public, anon;
grant execute on function public.m1_bootstrap_tenant(text,text,text,text,text,text,text,uuid,uuid) to authenticated;
-- 9. Revoke temporary role memberships from postgres
revoke m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner from postgres;
