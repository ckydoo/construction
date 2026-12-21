-- Exported unchanged from the live migration history: 202610150005 m1_module_owner_schema_usage.
-- M1-002A forward-only remediation: grant missing schema USAGE to module-owner roles.
-- In hosted Supabase, postgres requires temporary role membership to grant privileges
-- on schemas owned by NOLOGIN module owners.

grant m1_security_owner, m1_platform_owner, m1_iam_owner to postgres;
-- 1. iam module owner needs to resolve security helpers and query platform.tenants
grant usage on schema security to m1_iam_owner;
grant usage on schema platform to m1_iam_owner;
-- 2. security module owner needs to query iam and platform tables inside active_membership_id
grant usage on schema iam to m1_security_owner;
grant usage on schema platform to m1_security_owner;
-- 3. platform module owner needs to resolve security helpers
grant usage on schema security to m1_platform_owner;
revoke m1_security_owner, m1_platform_owner, m1_iam_owner from postgres;
