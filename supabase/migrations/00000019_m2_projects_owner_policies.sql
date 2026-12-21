-- Exported unchanged from the live migration history: 202610150019 m2_projects_owner_policies.
-- M2 Project Management: RLS Policies for m2_projects_owner on shared operational tables
-- Migration 0019: Adds RLS policies on iam.identity_refs, operations.audit_events, operations.outbox_events

grant m1_iam_owner, m1_operations_owner, m2_projects_owner to postgres;
-- 1. iam.identity_refs policy for m2_projects_owner
create policy projects_owner_identity_refs on iam.identity_refs
  to m2_projects_owner using (true) with check (true);
-- 2. operations.audit_events policy for m2_projects_owner
create policy projects_owner_audit_insert on operations.audit_events
  to m2_projects_owner using (true) with check (true);
-- 3. operations.outbox_events policy for m2_projects_owner
create policy projects_owner_outbox_insert on operations.outbox_events
  to m2_projects_owner using (true) with check (true);
revoke m1_iam_owner, m1_operations_owner, m2_projects_owner from postgres;
