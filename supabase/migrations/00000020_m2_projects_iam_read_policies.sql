-- Exported unchanged from the live migration history: 202610150020 m2_projects_iam_read_policies.
-- M2 Project Management: Read policies for m2_projects_owner on iam.memberships and platform.tenants
-- Migration 0020: Permits m2_projects_owner to read memberships and tenant records under FORCE RLS

grant m1_iam_owner, m1_platform_owner to postgres;
-- 1. iam.memberships read policy for m2_projects_owner
create policy projects_owner_memberships_read on iam.memberships
  for select to m2_projects_owner using (true);
-- 2. platform.tenants read policy for m2_projects_owner
create policy projects_owner_tenants_read on platform.tenants
  for select to m2_projects_owner using (true);
revoke m1_iam_owner, m1_platform_owner from postgres;
