-- Exported unchanged from the live migration history: 202610150007 m1_grant_extensions_usage.
-- M1-002B forward-only remediation: grant schema USAGE on extensions to m1_iam_owner.
-- rpc_private.bootstrap_tenant (owned by m1_iam_owner) executes with search_path=''
-- and resolves extensions.digest (pgcrypto) and extensions.citext.
-- Schema extensions is owned by postgres.

grant usage on schema extensions to m1_iam_owner;
