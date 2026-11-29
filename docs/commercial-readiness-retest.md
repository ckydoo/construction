# Commercial readiness corrections

## Scope
Local changes on arena/e43cc55d-construction following the supplied production retest. No deployment, database migration, live-record change, email or payment action performed. Main is unchanged.

## Submission contract
Incomplete DRAFT and INTERNAL_REVIEW quotations remain allowed. SUBMITTED and AWARDED require a real quotation date, either a validity date not before that date or explicit noExpiry=true (not both), nonempty scope, a finite nonnegative total, and submissionReviewed=true. A reviewed lump-sum scope is allowed; itemisation is not newly mandatory in the generic record form. Quote Studio retains its priced-line requirement. The review flag records confirmation, not a legal signature or independent audit.

Shared record invariants run on API create and update. Quote Studio and the generic form use these checks. HTML preview and PDF generation refuse incomplete historical submitted/awarded quotations rather than presenting formal documents with missing dates. This may block downloads of older quotations until a user reviews them; no backfill or fabricated confirmation was performed. Existing direct database access/RLS enforcement has not been audited or altered.

## Pipeline definition
Only already permission-scoped rows are used. OPEN enquiries without a visible linked quotation contribute their value. A quotation link uses leadId or conversion provenance. Linked quotations replace enquiry value even when terminal (AWARDED, LOST, ARCHIVED). Open quotations are DRAFT, INTERNAL_REVIEW and SUBMITTED. Multiple open quotations linked to the same enquiry are treated as alternatives, using the largest base-currency value once. Standalone quotations count independently. Deleting all linked quotations can return an OPEN enquiry to pipeline. This definition is exposed on the dashboard; separate genuine opportunities should use separate enquiries.

## Currency reporting
Removed the mixed project/budget/order/invoice/bill total. Reports now separates issued client invoice totals, outstanding client balances and outstanding recognised supplier bills by currency. Drafts, voids, project contracts, budgets, orders and certificates do not enter these three measures. Existing manual FX conversion remains in use. This does not implement a ledger or alter payment allocation mechanics.

## AI
Help explicitly describes individual-register lookup and the absence of reconciled cross-register financial summaries. Safe refusal is retained, not replaced with estimated answers.

## Verification
- scripts/commercial-readiness-qa.ts: missing/invalid dates, validity ordering, explicit no-expiry choice, review/scope/amount checks, serialization round-trip, validation of direct-update-shaped data, document guard wiring, conversion linkage and terminal statuses, linked alternatives, separate currency measures.
- QA fixture: pipeline 315, issued invoices 471.50, receivable 371.50, payable 0 for a draft 250 bill.
- TypeScript, field validation, existing verified QA regression, timesheet approval invariants and Ask Myla tests passed.
- Next production build passed before final copy/helper refinements; final build recorded below.

Limits: serialization and invariant tests are not authenticated API reload tests. Document guard source checks are not PDF-byte validation. No live two-tenant/role tests, browser scenario, database concurrency tests, provider tests, backups, paid-module workflow or mobile hardware acceptance was performed. Unrestricted production launch remains no-go pending staging verification and outstanding gates.

Final production build and the regression suites listed above passed after final refinements.

## Follow-up hardening (not deployed)
- Added pending migration `20261120000000_quotation_submission_integrity.sql`: invoker-rights database trigger guards submitted/awarded quotation dates, validity decision, amount, scope and review confirmation. Rejects conflicting indexed/JSON statuses. No backfill, grant or RLS changes. Existing incomplete rows remain readable but must be repaired or returned to draft before business edits/formal documents. The migration has **not** been applied to Supabase.
- Fixed partial record edits to preserve the authoritative indexed status when legacy JSON omits or contradicts it. Database quotation constraint errors now return a structured 422 from the service.
- Actual PostgreSQL trigger tests (`quotation-submission-db-qa.ts`) pass in disposable PGlite, including direct status updates, readback, rejection rollback, existing records, dates, no-expiry and invalid amounts.
- Actual CRUD service tests (`quotation-write-qa.ts`) pass with mocked Supabase storage, including incomplete submission, complete submission, status preservation, invalid edits, tenant query filter and database error handling. These do not prove authentication or RLS.
- Actual PDF route tests (`quotation-pdf-qa.ts`) generate bytes, verify PDF signature/content-disposition and parse the output with pdf-lib for dated/no-expiry quotations and drafts; incomplete submitted quotes return 422. Authentication, scope and data reads are mocked. This verifies real generation, not live downloads or visual pagination correctness.
- Added conversion-provenance and mixed-currency pipeline/report regressions.

Migration rollout: audit incomplete SUBMITTED/AWARDED rows in staging first; do not fabricate missing dates or review flags. Apply the migration alongside the code and repeat authenticated create/PATCH/reload and PDF downloads with distinct role/tenant accounts. Rollback the trigger with `drop trigger if exists records_quotation_submission_integrity on public.records;` then `drop function if exists public.app_validate_quotation_submission();` only if explicitly approved. This removes database protection but does not mutate quotation data. Application checks remain until code rollback.

## Authorised production deployment
Supersedes the pending-deployment notes above: deployed commit `864ad30ddebc43b7c0280a654d8ba74afdaf90a5` via Vercel `dpl_3dqvkFYaGw1gmM44eYKv8uPGtBVd`, confirmed READY/PROMOTED with myla.co.zw and app.myla.co.zw aliases assigned. Public login fetch succeeded; authenticated retest was not performed.
Applied `quotation_submission_integrity` to Supabase project `oeadisqfuyhelppinaxw`; catalog verification confirms `records_quotation_submission_integrity` enabled (`O`) for INSERT/UPDATE. No record backfill or customer communication.
Preflight aggregate: 18 AWARDED quotations (all missing review/validity, 16 missing date) and 5 SUBMITTED quotations (all missing review/validity). These require human completion before formal documents/business edits. Records were not changed. Unrestricted launch gates remain open. Deployment is from the session branch; main has not been merged.
