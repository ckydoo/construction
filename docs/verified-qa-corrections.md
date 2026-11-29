# Verified QA corrections — local implementation and verification

No deployment, remote migration application, live workspace creation or customer-record writes were performed. A new migration was exercised only in disposable local PostgreSQL. Regression fixtures are disposable in-memory objects, **not an authenticated disposable workspace**. The requested full seven-finding acceptance exercise remains incomplete.

## Findings and candidate changes

1. **Payables:** `src/app/api/[org]/overview/route.ts` previously summed every bill total. `src/lib/payables.ts` now recognises ISSUED/PARTIALLY_PAID/PAID/OVERDUE only, subtracts amountPaid, floors balances at zero and returns zero for PAID. Draft totals are separate. `src/lib/records.ts` derives outstanding for register/CSV; project API exposes the same payable summary. API invariants reject invalid payment/status combinations on subsequent saves. Removed overview's 30-second response and in-process cache so a fresh request recomputes. Outstanding is based on bill.amountPaid, not a new payment reconciliation ledger. Existing inconsistent PAID records need review; no automatic monetary backfill. Currency conversion uses existing manual settings; missing-rate behaviour and cross-page displayed FX still need end-to-end verification.
2. **Supplier:** existing vendor reference disappeared because its target belongs to disabled procurement. `src/lib/resources.ts` adds standalone supplierName and optional delivery-note link; `src/lib/record-invariants.ts` requires vendorId or a nonblank supplierName on create/edit. Legacy supplierless rows remain readable and require remediation on save. HTML/PDF use supplierName, or an explicit missing-supplier message. Existing `validateRefs` checks organization/resource/id/deleted state through the caller's Supabase client. This is a fallback identity, **not a Starter supplier selector**. API reference validation and a new DB trigger now check supplier/job/order consistency. Disposable DB tests reject cross-tenant IDs. Full linked-supplier downgrade behaviour, explicit reference-entitlement enforcement and authenticated cross-tenant API/RLS tests remain outstanding. Do not call this finding fully resolved.
3. **Cost chart:** overview previously used only budget actuals. It now uses `computeJobProfitability` and `profitabilityCostBreakdown` for the same included job statuses. Reports explicitly exclude unassigned costs. Labour recognises POSTED only (not draft/submitted/approved); bills use recognised statuses; approved/reimbursed expense policy is unchanged. Existing precedence remains manual project actuals → budget actuals → transactions, not an additive ledger. Categories now follow that chosen source instead of attributing a manual actual to unrelated budget categories. Project summary also uses posted-only labour. No new commitment or completion rule. Removed the six-category truncation and tested seven-category totals. Negative adjustments/refunds remain outside comprehensive reconciliation. Project summary now calls the shared profitability function instead of maintaining a second calculation.
4. **Tasks/programme:** tasks already belong to Projects. Basic tasks/dates remain included; resources and Settings labels no longer imply a separate functioning premium programme. `src/lib/catalog.ts` marks scheduling as reserved/no separate feature. Settings does not offer its empty toggle. No new premium workflow was invented. Existing route/API guards remain in place. Pure Starter/Pro server guard tests pass, including disabled Projects and invalid roles. Live Starter/Pro, downgrade and direct-database plan enforcement tests remain pending.
5. **Documents:** `src/lib/document-wording.ts` supplies shared draft introduction/payment wording to preview and PDF. Draft/internal-review quotes say not submitted; quotes no longer default to a nonexistent payment date; invoice due wording is retained. Missing quotation dates stay “Not set” rather than silently falling back to createdAt. Supplier names have a standalone fallback. Added validUntil to quotation fields, Studio, review, serialization and HTML/PDF metadata. Invalid/reversed dates are rejected. Removed the implicit date change when switching to Submitted. Blank dates remain blank and date/validity round-trips are tested. Configured custom wording and actual downloaded PDF parity remain pending.
6. **Ask:** `src/lib/ask-myla.ts` recognises job/project questions with multiple financial metrics and gives a precise limitation before calling the provider. It explicitly says no records were read, no totals calculated and no job existence confirmed. It does **not** return the supplied QA balances as if retrieved. The endpoint retains authentication, access, billing and consent checks; presets are unchanged. This is the allowed unavailable-data path, **not successful financial inference**. Other custom prompts and the live MYLA_GENERATION provider failure remain unresolved. No credentials/models were changed and no provider quota was consumed by these tests.
7. **Safeguards:** getting-started entry wording, no-budget forecast and zero-progress/closeout rules were not intentionally changed. Existing profitability tests pass. Full dashboard/closure regressions remain pending; no new completion condition was introduced.

## Automated verification executed

- `npx tsx scripts/verified-qa-regression.ts` — PASS: payable boundaries, supplier invariant, posted-only labour/chart fixture, draft/invoice wording, precise financial limitation and preset preservation.
- `npx tsx scripts/profitability-defs-qa.ts` — 6 PASS / 0 FAIL. Updated category expectation to Unallocated because manual project actuals must not borrow unrelated budget categories; added sum reconciliation assertion.
- `npx tsx scripts/ask-myla-qa.ts` — PASS (existing pure/static checks, not live tenancy/inference).
- `npx tsc --noEmit` — PASS.
- `git diff --check` — PASS.

Initial compiler attempt failed because dependencies were absent; after `npm ci --ignore-scripts`, the repository compiler passed. Initial profitability test failed on its old Materials expectation; source-precedence reconciliation is now tested explicitly. Production build passed (with a Supabase dependency Edge-runtime process.version warning). No browser/live API or downloaded CSV/PDF content verification was performed.

## Migration and rollout gates

New fields live in existing records.data JSON. Migration `supabase/migrations/20261118000000_supplier_bill_integrity.sql` adds an invoker-rights trigger enforcing supplier identity, amount/status consistency and tenant/job/vendor/order references on bill writes. It performs no backfill. `scripts/supplier-bill-db-qa.ts` passes in disposable PGlite PostgreSQL, including legacy readability and remediation, standalone/linked bills and rejected tenant/job/payment mismatches. This does not substitute for full Supabase RLS integration testing. Apply the migration only after rollout authorisation and staging/RLS verification. Rollback: drop trigger `records_supplier_bill_integrity` on `public.records`, then drop function `public.app_validate_supplier_bill()`; do not delete JSON data. Existing rows must not be assigned invented suppliers or paid amounts. Review supplierless bills, inconsistent payment statuses and missing FX rates in an authorised disposable environment first. Posted-only labour changes reported actuals for previously approved-but-unposted sheets; communicate this policy before release. The optional JSON fields can remain after rollback; no destructive cleanup is needed.

Do not deploy this candidate until remaining acceptance gaps below are closed and rollout is authorised.

## Manual retest checklist (not executed)

- In an authorised disposable Starter workspace, recreate the fictional baseline. Draft bill250 → supplier payable0; posted labour80 → job/report80; invoice471.50/payment100 → outstanding371.50 after navigation and reload.
- Bill status matrix: draft, issued, partial, paid, overdue, void; compare dashboard, job, CSV and register. Exercise missing FX, ZWG, repeated reloads, refunds and duplicate payment attempts.
- Supplierless create/edit rejected; legacy row still readable; enter real fictional supplier identity. Test foreign-tenant IDs, disabled-module links, Pro order/receipt links and downgrade retention without duplicate cost.
- Confirm Starter basic tasks and dates work through UI/API; Projects disabled/unauthorised/cross-tenant operations fail; test Pro and downgrade. No empty programme feature should be advertised as usable.
- Draft quote has draft introduction and no implied invoice due date. Compare review/save/reload/HTML/downloaded PDF with blank and set date, submitted quote, invoice and custom company terms.
- Exact QA summary question gives the explicit limitation without a provider call. Presets remain functional. Separately obtain a safe live invocation trace for MYLA_GENERATION; test blank/ambiguous/large/unauthorised questions without secret/question logging.
- Confirm entries are not labelled completed, provisional forecast remains provisional, 0% overbilling safeguard and existing closeout checks remain intact.

## Explicitly untested / blocked

Authenticated disposable-workspace reproduction; live multi-user/RLS/plan/downgrade tests; full direct-SQL/RLS integration; live AI inference; browser freshness verification (overview now refetches on mount); actual file downloads; browser validity-date workflow; complete supplier selector requirement; adjustments/refunds and complete procurement accounting. Previously unexercised modules remain unverified. No claim of full seven-finding completion is made.

## Follow-up verification

- `npx tsx scripts/supplier-bill-db-qa.ts` — PASS, disposable PostgreSQL trigger checks (not production).
- `npx tsx scripts/task-plan-qa.ts` — PASS, Starter/Pro server guards and supplier/procurement field visibility.
- `npx tsx scripts/record-invariants-qa.ts` — PASS.
- `npm run build` — PASS; dependency Edge-runtime warning noted above.
- Overview API is no-store; Dashboard and Reports queries now refetch on mount. No change to global query caching.

The migration has **not** been applied remotely. Ask's financial limitation remains deliberate; live provider generation remains unresolved, not silently treated as fixed.

## Authorised rollout (latest status supersedes local-only notes above)

User explicitly requested deployment. Applied `supplier_bill_integrity` to the Construction Supabase project; no existing bill data was backfilled. Deployed ai-quotation version 8 with fixed, allowlisted provider HTTP failure categories, replacing the ambiguous generation failure code. Provider key, model, privacy restrictions, free-only pricing and quota are unchanged. This is diagnostic correction, not proof of successful inference. Local AI mock/auth/quota/failure tests and TypeScript passed. Frontend deployment status is recorded separately after Vercel completion.

Frontend deployment `dpl_4JaSNCe3uQhx3sbWAcPLqLt5asv4`, commit `e564e09e6e5274cfab807cd1f8259ed8f794c989`, verified READY/PROMOTED with myla.co.zw and app.myla.co.zw aliases assigned. Supplier-bill trigger verified enabled in production. Edge ai-quotation is ACTIVE v8. These checks verify deployment/configuration, not authenticated workflow or live inference success.
