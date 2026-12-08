# Client lookup and record counts

The paid model release changed provider routing, not the application's four-register capability allowlist. The reported client-count question was therefore refused even with successful model interpretation.

This follow-up adds clients to the supported read-only registers and adds count plans for clients, quotations, invoices, jobs and tasks. Exact prompts such as “How many clients do we have?” and “count customers” use a deterministic server plan and do not require a paid inference call. Other phrasings use the updated Edge interpreter. Counts are not financial summaries, sums or forecasts.

The web route retains authentication, billing access, temporary-password, consent, resource-enabled and role checks before reading records. The count helper retains caller-bound Supabase/RLS plus explicit tenant, resource, non-deleted and row-scope filters. It uses keyset pagination in 500-row batches rather than the 200-row lookup preview. At the 10,000-candidate/15-second scan limit it does not return a partial number as an exact total. Errors fail closed. Counts cover all statuses, including prospects/inactive clients, and are access-scoped rather than necessarily organisation-wide. They are not transaction-snapshot counts; concurrent changes can affect observations.

Unsupported filtered counts (e.g. active clients in Harare) are not silently treated as unfiltered counts by built-in matching. Interpreter instructions also require refusal of unsupported constraints; interpretation still needs live acceptance testing.

Tests passed: actual ask route with mocked auth/storage/planner; helper pagination above 200/1000 rows; zero, role/module denial, tenant/deleted filters, row scope, failed reads and scan-limit refusal; existing AI routing/diagnostics and TypeScript. Production build passed. This does not verify live Supabase RLS or the authenticated client-count answer.

Not deployed. Rollout needs both the web application and the updated Edge interpreter; the prior paid-primary Edge v9 remains live until explicitly replaced. Financial multi-register summaries remain unsupported.

Superseded scope: the subsequent catalogue expansion covers lookup/count across all 49 register definitions, subject to enabled modules and read permissions. See `myla-platform-assistant.md` for the current boundaries. Both changes remain undeployed.
