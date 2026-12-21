-- Exported unchanged from the live migration history: 202610150008 m1_invitations_schema_rls.
-- M1-003: Tenant Invitations Schema, Indexes, and RLS Policies
grant m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner to postgres;
-- 1. Table: iam.invitations
create table if not exists iam.invitations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  email extensions.citext not null,
  role_id uuid not null,
  invitation_token_hash bytea not null unique,
  state text not null default 'pending' check (state in ('pending', 'accepted', 'revoked', 'expired')),
  expires_at timestamptz not null default (clock_timestamp() + interval '7 days'),
  invited_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  invited_at timestamptz not null default clock_timestamp(),
  accepted_at timestamptz,
  accepted_by uuid references iam.identity_refs(user_id) on update restrict on delete restrict,
  accepted_membership_id uuid,
  revoked_at timestamptz,
  revoked_by uuid references iam.identity_refs(user_id) on update restrict on delete restrict,
  revocation_reason text check (revocation_reason is null or char_length(revocation_reason) <= 500),
  resend_count integer not null default 0 check (resend_count >= 0),
  last_resent_at timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  version bigint not null default 1 check (version > 0),

  -- Composite tenant-safe foreign key: role MUST belong to the SAME tenant
  foreign key (tenant_id, role_id) references iam.roles(tenant_id, id) on update restrict on delete restrict,

  -- Foreign key linking accepted membership safely
  foreign key (tenant_id, accepted_membership_id) references iam.memberships(tenant_id, id) on update restrict on delete restrict,

  -- Normalized email constraint
  constraint invitations_email_normalized check (
    email::text = lower(btrim(email::text)) and char_length(email::text) between 3 and 320 and email::text ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  )
);
alter table iam.invitations owner to m1_iam_owner;
-- Indexes for active pending constraint and lookups
create unique index if not exists invitations_active_tenant_email_idx
on iam.invitations(tenant_id, email) where state = 'pending';
create index if not exists invitations_token_hash_idx
on iam.invitations(invitation_token_hash) where state = 'pending';
create index if not exists invitations_tenant_state_idx
on iam.invitations(tenant_id, state, created_at desc);
-- Revoke direct table privileges from public, anon, authenticated
revoke all on iam.invitations from public, anon, authenticated;
-- Row Level Security
alter table iam.invitations enable row level security;
alter table iam.invitations force row level security;
-- Policies for m1_iam_owner
drop policy if exists iam_owner_invitations on iam.invitations;
create policy iam_owner_invitations on iam.invitations
to m1_iam_owner using (true) with check (true);
-- Read policy for m1_security_owner
grant select on iam.invitations to m1_security_owner;
drop policy if exists security_owner_invitations_read on iam.invitations;
create policy security_owner_invitations_read on iam.invitations
for select to m1_security_owner using (true);
-- Permissive outbox event insert policy for invitation and membership lifecycle events
drop policy if exists iam_owner_outbox_invitations on operations.outbox_events;
create policy iam_owner_outbox_invitations on operations.outbox_events
for insert to m1_iam_owner
with check (
  aggregate_type in ('tenant', 'invitation', 'membership') and
  event_type in (
    'invitation.created', 'invitation.resent', 'invitation.revoked', 'invitation.accepted',
    'membership.state_changed', 'membership.role_assigned', 'membership.role_revoked'
  )
);
-- Revoke temporary role memberships from postgres
revoke m1_security_owner, m1_platform_owner, m1_iam_owner, m1_operations_owner from postgres;
