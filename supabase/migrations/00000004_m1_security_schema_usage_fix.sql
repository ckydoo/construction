-- Exported unchanged from the live migration history: 202610150004 m1_security_schema_usage_fix.
-- M1-002A forward-only remediation: grant missing schema USAGE to module-owner roles
-- so existing table SELECT and function EXECUTE grants can resolve.
-- Migration execution role (postgres) has direct authority to grant USAGE.

grant usage on schema security to m1_iam_owner;
grant usage on schema platform to m1_iam_owner;
grant usage on schema iam to m1_security_owner;
grant usage on schema platform to m1_security_owner;
grant usage on schema security to m1_platform_owner;
