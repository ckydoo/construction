# Requester-approved MYLA actions

## Policy selected by the user
The requesting user approves their own exact create/update/delete proposal, only within their existing role, module, billing and record-scope permissions. Business/workflow approvals are separate and are not replaced by this confirmation.

## Implemented locally
- Action preparation panel in Ask Myla for registered resources the user may mutate. Uses the normal form and reference picker, not a JSON/SQL editor or browser confirmation modal.
- Chat can select a preparation intent (`prepare-create`, `prepare-update`, `prepare-delete`), but cannot execute. Exact simple requests work deterministically; other phrasings need the updated interpreter.
- The user selects the actual record, enters/finishes the fields and submits **Review proposal**, not Save. The assistant does not yet extract arbitrary field values from prose; this is deliberately form-assisted CRUD, not complete conversational mutation.
- Proposal preparation rechecks permissions, target scope/version, editable fields, references, workflow transition and record validation. The server derives applicable line-item totals. Reference changes show accessible labels and stable IDs. The review shows create fields, update before/after or exact soft-delete target.
- Server-owned proposals bind immutable payload to organisation/requester and expire after 10 minutes. No direct anonymous/authenticated table grants. Service credentials are used only for proposal storage, never for executing record CRUD.
- Approval rechecks permissions, scope, target version and validation. A conditional pending-to-executing claim allows only one execution per proposal, including duplicate clicks. Create uses a proposal-derived unique record ID. Update and delete use target version preconditions, including compare-and-swap at the write.
- Cancelled, expired, failed, executed and uncertain proposals cannot be replayed. If execution/outcome recording fails ambiguously, the state is unknown/executing and the user must inspect the register; there is no automatic retry that could duplicate a change.
- CRUD calls the existing record services using the caller-bound Supabase client and existing database controls. Proposal/approval metadata plus normal record audit events identify the acting user. Record logging remains best-effort as in the existing service; durable proposal states record execution attempts.

## Limits / rollout requirements
Not deployed. Requires `20261121000000_myla_action_proposals.sql`, web release and Edge interpreter release. No live record edits, accounts, emails, payments or migrations executed in this implementation turn.

Not all platform operations are generic records: receipt allocation/reversal, wallet movement, invitations, billing checkout, uploads, sending email and specialised approval actions remain their dedicated workflows. Approval here does not grant those capabilities. This is not certification that every financial resource's existing delete behaviour or every paid module is safe; those require staging acceptance before this feature is enabled in production.

Proposals contain reviewed record data and must be treated as sensitive tenant data. Their service-only storage is intentional. Retention/cleanup needs an agreed policy; no destructive scheduled cleanup is introduced here. Execution and proposal status are not one database transaction: an uncertain state is deliberately non-retryable. No autonomous or bulk mutation is provided.

## Verification
- Actual approval route with mocked storage: explicit approval, cross-user/tenant rejection, permission revocation, expiry, stale record, cancellation, parallel duplicate submissions, create/update/delete dispatch, and unknown outcome without replay.
- Actual preparation service with mocked reads: field validation, hidden-field rejection, permissions/module/billing/temp-password checks, update diff and target version.
- Disposable PostgreSQL migration: direct anon/authenticated access denied, service storage, atomic claim, non-replay of unknown state.
- Existing quotation update regression, assistant catalogue/count/route suites, TypeScript and production build passed locally.

Still pending: browser approval UX acceptance, real two-tenant/role/RLS tests, concurrency against real records, all supported resource lifecycle tests and recovery drills. The implementation is not ready for unrestricted launch merely because the local tests passed.

## Conversational extraction follow-up
The previous prose-extraction limitation is now narrowed: explicitly supplied scalar values can be extracted with literal evidence, resolved against actual accessible target candidates and prefilled into the review form. Unsupported references/items/attestations remain manual. Read-only proposal outcome recovery has also been added. See `myla-conversational-actions.md` for exact verification and remaining limitations. Still not deployed.

## Deployment attempt — blocked by Supabase Management API
User authorised deployment. The connector's create_migration call for `myla_action_proposals` returned HTTP 502 with an explicit warning that it might already have taken effect. A read-only state check for the table and migration history also returned HTTP 502. Migration state is UNKNOWN; do not blindly repeat the migration. No Edge Function or Vercel release was attempted after that failure, to avoid publishing code with an unverified dependency. No QA/customer records were created or edited. Resume by checking table schema, grants/RLS and migration history once Supabase Management API is healthy, then deploy the matching Edge and web releases and perform separate authorised live acceptance tests.
