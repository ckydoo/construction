# Conversational actions: explicit values → record resolution → approval

> Screen change, December 2026: a requested change now goes straight from the question to one of three steps on the same page: select the record, complete the form, or review the current and proposed values. The always-open action panel, **Draft from my request** and **Prepare** buttons are gone. The server checks, the 10-minute proposal and the single explicit approval are unchanged.

## Implemented locally
The assistant's action intent now carries the original request into **Draft from my request**. A dedicated authenticated drafting endpoint supplies only the selected register's editable scalar schema and the user's request to the existing paid-primary/free-fallback model. No stored records are sent to the provider.

The output is a constrained target-name fragment and field/value/evidence triples. The server rejects unknown fields/IDs, duplicate field edits, invented targets, values without literal request evidence, invalid field values and unsupported value types. It does not display provider-generated instructions/questions. Missing required create fields generate fixed schema-based prompts. Free-form references, line items and workflow attestations remain explicit form selections—not invented IDs. Dates must be literal valid dates; numeric values must be literal decimals; enum values must match actual options. Unsupported normalisations/clears must be completed manually in the form.

Target resolution queries only the tenant's non-deleted register under caller RLS plus explicit row scope. Wildcards in user names are escaped. Duplicate candidates are displayed and no first-match guess is made. A single candidate is preselected only when the bounded scan is complete. Zero/incomplete matches require explicit selection/refinement. Database errors are not reported as zero matches.

The actual record is fetched again before showing the editable form. Proposed values prefill the form, leaving the original row/version intact for the server's before/after review. Updates send only changed fields or explicitly extracted values; untouched form defaults are not silently written. Nothing executes until the existing requester-bound proposal is explicitly approved. Success links to the saved record/register.

A new read-only proposal outcome endpoint supports uncertain-response recovery. It checks requester, tenant, permissions and record scope, returns status/source links and never retries a write. An existing update target is not treated as proof of success. The UI disables repeat approval after an uncertain response and offers **Check outcome**.

## Verification
- Grounding parser tests: phone extraction, invented values/IDs, hidden fields, missing required data, duplicates, empty/partial results, wildcard escaping and read failures.
- Actual drafting route with mocked provider/storage: permission/consent before inference, schema-only context, fabricated-value rejection, duplicate candidates and provider failure.
- Actual approval route: existing stale/expiry/duplicate tests plus read-only unknown-outcome recovery and cross-user denial.
- Real browser at 390px using actual MylaActions, RecordForm and review UI with mocked APIs: selects the intended duplicate, prefills phone, sends only that field with the selected ID/version, shows before/after, performs zero mutations before approval, then links to the saved record. No horizontal overflow or browser runtime errors in this fixture.
- TypeScript, existing assistant suites and production build passed during implementation. Temporary browser tooling is not an application dependency.

## Not complete / not deployed
These are local tests, not successful live model interpretation, authenticated two-tenant tests or a production acceptance run. No migrations, live data writes or deployments were performed here. Production still requires the proposal migration, coordinated web/Edge deployment, then controlled authenticated acceptance tests. Drafting can use a second provider/quota request after intent classification; exact deterministic intents avoid the first provider call. It retains the existing 20-request workspace quota, not 20 complete multi-step conversations.

Remaining work includes reconciled cross-register finance, advanced constrained filters, document-content retrieval, full lifecycle coverage for paid modules and live tenant/role/concurrency/recovery tests. The feature still deliberately routes specialised payment, approval and administrative actions through their dedicated workflows. It is not an unrestricted autonomous agent or an industrial-grade certification.
