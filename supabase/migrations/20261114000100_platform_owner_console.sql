-- Platform-owner console: runtime enforcement, monitoring and audited overrides.
-- Live migration name: platform_owner_console_v1

alter table public.organization_billing_overrides
  add column if not exists override_status text;

alter table public.organization_billing_overrides
  drop constraint if exists organization_billing_overrides_override_status_chk;
alter table public.organization_billing_overrides
  add constraint organization_billing_overrides_override_status_chk
  check (override_status is null or override_status in (
    'trial_required','comped','trialing','active','past_due','grace',
    'locked','cancelled','switch_pending'
  ));

alter table public.organization_billing_overrides
  drop constraint if exists organization_billing_overrides_custom_plan_id_chk;
alter table public.organization_billing_overrides
  add constraint organization_billing_overrides_custom_plan_id_chk
  check (custom_plan_id is null or custom_plan_id in ('STARTER','PRO','ENTERPRISE'));

create index if not exists organization_billing_overrides_effective_idx
  on public.organization_billing_overrides (effective_from, effective_to);

create table if not exists public.platform_runtime_state (
  id smallint primary key default 1 check (id = 1),
  maintenance_mode boolean not null default false,
  maintenance_message text not null default 'MYLA is undergoing scheduled maintenance. Please try again shortly.',
  maintenance_lockout boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  constraint platform_runtime_lockout_requires_banner
    check (not maintenance_lockout or maintenance_mode)
);

create table if not exists public.organization_access_controls (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  suspended boolean not null default false,
  reason text,
  suspended_by uuid references auth.users(id) on delete set null,
  suspended_at timestamptz,
  lifted_by uuid references auth.users(id) on delete set null,
  lifted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  note text
);
create index if not exists organization_access_controls_suspended_idx
  on public.organization_access_controls (suspended) where suspended;

create table if not exists public.platform_owner_actions (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid not null,
  actor_email text not null,
  action text not null,
  target_type text not null,
  target_id text,
  organization_id uuid references public.organizations(id) on delete set null,
  summary text not null,
  before_values jsonb,
  after_values jsonb,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists platform_owner_actions_created_at_idx
  on public.platform_owner_actions (created_at desc);
create index if not exists platform_owner_actions_org_idx
  on public.platform_owner_actions (organization_id);

select set_config('platform.config.note', 'Platform-owner console runtime state initialised.', true);
insert into public.platform_runtime_state (id, maintenance_mode, maintenance_message, maintenance_lockout)
values (1, false, 'MYLA is undergoing scheduled maintenance. Please try again shortly.', false)
on conflict (id) do nothing;
select set_config('platform.config.note', '', true);

do $$
declare
  t text;
begin
  foreach t in array array[
    'platform_runtime_state','organization_access_controls','platform_owner_actions'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'platform_runtime_state','organization_access_controls','organization_billing_overrides'
  ] loop
    execute format('drop trigger if exists platform_config_audit on public.%I', t);
    execute format($f$
      create trigger platform_config_audit
      after insert or update or delete on public.%I
      for each row execute function public.platform_config_audit_trigger()
    $f$, t);
  end loop;
end $$;
