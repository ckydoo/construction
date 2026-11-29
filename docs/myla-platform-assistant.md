# Database-grounded platform assistant: catalogue expansion

## Scope and boundary
Replaces the five-register hard-coded allowlist with the existing 49-register application catalogue. This is a read-only lookup/count foundation, **not** a claim that arbitrary business questions are now supported or that live RLS/model behaviour is certified.

- Only enabled registers readable by the caller's role enter the model's catalogue. The catalogue contains labels/descriptions, not database records.
- Model proposes only `{resource,filter,query}`. Unknown keys/resources/filters, invalid search lengths and unsupported combinations fail closed. Role/module checks are repeated before the query; model output never supplies SQL, organisation IDs, record IDs or URLs.
- Exact register count prompts run deterministically without provider inference. Other natural-language requests need provider interpretation.
- Count uses paginated database reads with RLS plus explicit tenant, deletion and row-scope restrictions. No partial result is presented as an exact count on errors/limits. All statuses are included and described explicitly.
- Lookup shows source links and deterministic excerpts from visible register columns. Hidden metadata, disabled reference fields, raw reference IDs and arbitrary objects are not exposed as facts. Missing values say Not recorded; no currency is invented. No record content is sent back to the LLM for summarisation.
- Lookup remains a bounded 200-candidate preview, displaying at most 12 accessible matches. It explicitly does not claim completeness. Counts have a separate 10,000-candidate/15-second scan limit and reject incomplete totals.
- Ambiguous/unsupported plans return a clarification and explicitly say no records were read. Database failures return errors, not zero counts or invented answers.
- One paid model attempt and one eligible free fallback remain as approved; no model/price/privacy changes in this expansion.
- Web timeouts allow 60 seconds for interpretation plus bounded reads within a 90-second route/client budget.

## Still unsupported
Cross-register reconciled financial summaries, arbitrary date/status/assignee filters, filtered counts, specific-field questions, forecasts, document-content search, authentication/configuration-table access, write actions and arbitrary SQL. Register lookup is broader, but these require separately designed/tested tools. The model may still misinterpret natural language; role tests and strict output validation do not prove semantic accuracy.

## Verification
Local suites cover all 49 resource definitions and every configured role's read allowlist; actual web route for every Owner-accessible register with mocked records; client count; disabled modules; unsupported plans; query bounds; source links/evidence; >200 and >1000 pagination; scope filters; zero/error/scan-limit cases; paid/free routing and catalogue interpretation request wiring. TypeScript and production build are required before rollout. Authenticated two-tenant/RLS tests and live model acceptance remain pending. No live accounts or records created.

## Rollout
Not deployed. Ship both web code and updated Edge interpreter. Existing live paid-primary Edge v9 is unchanged. Do not claim live client counts or full-platform AI capability from the successful local suites alone.

Verification result: catalogue, route, pagination/count, Edge routing, diagnostic suites, TypeScript and production build all passed locally. Storage/auth/provider boundaries were mocked except the actual application functions exercised by the harnesses.

## Requester-approved CRUD follow-up
The prior read-only boundary now applies to lookup/count, not the whole assistant. Form-assisted create/update/soft-delete proposals and explicit requester approval have been implemented locally; see `myla-approved-actions.md`. Natural-language action plans only open preparation, never mutate records. Arbitrary prose-to-field extraction and special financial/admin operations remain unsupported. No part of this combined expansion has been deployed.
