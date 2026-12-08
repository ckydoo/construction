# Requester-approved MYLA actions

## Policy selected by the user
The requesting user approves their own exact create/update/delete proposal, only within their existing role, module, billing and record-scope permissions. Business/workflow approvals are separate and are not replaced by this confirmation.

## Implementation
- Action preparation panel in Ask Myla for registered resources the user may mutate. Uses the normal form and reference picker, not a JSON/SQL editor or browser confirmation modal.
- Chat can select a preparation intent (`prepare-create`, `prepare-update`, `prepare-delete`), but cannot execute. Exact simple requests work deterministically; other phrasings need the updated interpreter.
- The user selects the actual record, enters/finishes the fields and submits **Review proposal**, not Save. The assistant does not yet extract arbitrary field values from prose; this is deliberately form-assisted CRUD, not complete conversational mutation.
- Proposal preparation rechecks permissions, target scope/version, editable fields, references, workflow transition and record validation. The server derives applicable line-item totals. Reference changes show accessible labels and stable IDs. The review shows create fields, update before/after or exact soft-delete target.
- Server-owned proposals bind immutable payload to organisation/requester and expire after 10 minutes. No direct anonymous/authenticated table grants. Service credentials are used only for proposal storage, never for executing record CRUD.
- Approval rechecks permissions, scope, target version and validation. A conditional pending-to-executing claim allows only one execution per proposal, including duplicate clicks. Create uses a proposal-derived unique record ID. Update and delete use target version preconditions, including compare-and-swap at the write.
- Cancelled, expired, failed, executed and uncertain proposals cannot be replayed. If execution/outcome recording fails ambiguously, the state is unknown/executing and the user must inspect the register; there is no automatic retry that could duplicate a change.
- CRUD calls the existing record services using the caller-bound Supabase client and existing database controls. Proposal/approval metadata plus normal record audit events identify the acting user. Record logging remains best-effort as in the existing service; durable proposal states record execution attempts.

## Limits / rollout requirements
Deployment status is recorded below. Live business-record acceptance remains separate from deployment.

Not all platform operations are generic records: receipt allocation/reversal, wallet movement, invitations, billing checkout, uploads, sending email and specialised approval actions remain their dedicated workflows. Approval here does not grant those capabilities. This is not certification that every financial resource's existing delete behaviour or every paid module is safe; those require staging acceptance before this feature is enabled in production.

Proposals contain reviewed record data and must be treated as sensitive tenant data. Their service-only storage is intentional. Retention/cleanup needs an agreed policy; no destructive scheduled cleanup is introduced here. Execution and proposal status are not one database transaction: an uncertain state is deliberately non-retryable. No autonomous or bulk mutation is provided.

## Verification
- Actual approval route with mocked storage: explicit approval, cross-user/tenant rejection, permission revocation, expiry, stale record, cancellation, parallel duplicate submissions, create/update/delete dispatch, and unknown outcome without replay.
- Actual preparation service with mocked reads: field validation, hidden-field rejection, permissions/module/billing/temp-password checks, update diff and target version.
- Disposable PostgreSQL migration: direct anon/authenticated access denied, service storage, atomic claim, non-replay of unknown state.
- Existing quotation update regression, assistant catalogue/count/route suites, TypeScript and production build passed locally.

Still pending: browser approval UX acceptance, real two-tenant/role/RLS tests, concurrency against real records, all supported resource lifecycle tests and recovery drills. The implementation is not ready for unrestricted launch merely because the local tests passed.

## Conversational extraction follow-up
The previous prose-extraction limitation is now narrowed: explicitly supplied scalar values can be extracted with literal evidence, resolved against actual accessible target candidates and prefilled into the review form. Unsupported references/items/attestations remain manual. Read-only proposal outcome recovery has also been added. See `myla-conversational-actions.md` for exact verification and remaining limitations. See deployment status below.

## Deployment retry
The initial Supabase Management API 502 blocker was resolved by a read-only check confirming the proposal table did not exist, followed by a successful migration. Do not reapply it. Production RLS is enabled; direct anon/authenticated reads and authenticated insert/update privileges are denied.

- Supabase project: `oeadisqfuyhelppinaxw`; migration `myla_action_proposals` applied.
- Edge function `ai-quotation`: ACTIVE version 10, with existing trusted-backend authentication and `verify_jwt:false` preserved.
- Application release commit: `ee6a1ce0c618f13ca31616ab21e3b17d295ac710`.
- Vercel production deployment: `dpl_FN8csyX3dpFkXXxswzPKpFuSWpnJ` — READY / PROMOTED; production aliases include `app.myla.co.zw` and `myla.co.zw`. Public login page retrieval succeeded after promotion (not an authenticated smoke test).
- Local action, preparation, conversation/parser/route, catalogue/count, assistant, Edge routing, disposable PostgreSQL and TypeScript checks passed again during deployment.

No QA/customer records were created, updated or deleted for deployment verification. Local/mocked tests and deployment health do not establish live model inference, authenticated CRUD acceptance, or real two-tenant/role isolation. These remain pending separately authorised acceptance.
