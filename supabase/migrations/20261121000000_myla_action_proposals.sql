-- Proposals are server-owned review snapshots, not an alternate records API.
-- No authenticated/anonymous direct access; app routes bind tenant + requester.
create table if not exists public.myla_action_proposals (
 id uuid primary key,
 organization_id uuid not null references public.organizations(id) on delete cascade,
 requester_id uuid not null references auth.users(id) on delete cascade,
 operation text not null check (operation in ('create','update','delete')),
 resource text not null,
 target_id text,
 expected_updated_at timestamptz,
 payload jsonb not null default '{}',
 review jsonb not null,
 state text not null default 'pending' check (state in ('pending','executing','succeeded','failed','unknown','cancelled')),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 approved_at timestamptz,
 finished_at timestamptz,
 result_id text
);
alter table public.myla_action_proposals enable row level security;
revoke all on public.myla_action_proposals from public, anon, authenticated;
grant select, insert, update on public.myla_action_proposals to service_role;
create index if not exists myla_proposals_requester on public.myla_action_proposals(organization_id,requester_id,created_at);
