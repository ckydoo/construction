create table if not exists public.monitor_events (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('heartbeat','error')),
  source text not null,
  level text not null default 'info' check (level in ('info','warn','error')),
  message text,
  detail jsonb,
  created_at timestamptz not null default now()
);
create index if not exists monitor_events_created_at_idx on public.monitor_events (created_at desc);
create index if not exists monitor_events_source_created_at_idx on public.monitor_events (source, created_at desc);
alter table public.monitor_events enable row level security;
comment on table public.monitor_events is 'In-house monitoring: cron heartbeats and server errors. Service-role write only; RLS enabled with no client policies.';