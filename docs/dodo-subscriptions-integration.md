# Dodo Payments recurring subscriptions — implementation preparation

Status: **isolated test console deployed; real billing integration is not implemented or ready for live payments**. The test-only console runs on production hosting for the approved `codzlab contruction` workspace. Its staging migration is applied. Sandbox observations do not settle MYLA invoices, change entitlements, or modify Paynow.

Observed end-to-end: an administrator completed a Starter test checkout. The test database recorded one USD 6.00 payment with zero tax, and processed `payment.succeeded`, `subscription.active`, `subscription.renewed` and `subscription.updated` events. The provider-reported test period runs from 2026-12-08 to 2027-01-08. Cancellation at period end is recorded as scheduled; eventual termination and absence of a subsequent charge have not yet been observed. The `subscription.renewed` event alone is not evidence of a subsequent renewal payment.

Local mocked and PGlite checks cover webhook signatures, checkout reservation, provider matching and a local-only atomic settlement prototype. The prototype is not a production migration. Paynow and DPO do not share its locking protocol. A database lock after a payment arrives cannot prevent two providers from charging: gateway selection, provider mandates and ambiguous external checkout outcomes must also be coordinated before any charge is initiated.

Dodo's subscription guide documents hosted checkout and automatic renewal. Importantly, `subscription.active` can mean a payment method is authorized before a payment succeeds; it is not sufficient on its own to mark a MYLA invoice paid. Webhooks are signed over the raw body using Standard Webhooks; duplicate and out-of-order events require persistent handling.

Sources: https://docs.dodopayments.com/developer-resources/subscription-integration-guide and https://docs.dodopayments.com/developer-resources/webhooks

## User-provided product IDs

The user reports these are Dodo test-mode subscription products. Starter was exercised in the test console at USD 6 with zero tax and a provider-reported monthly period. Pro and Enterprise still require independent verification. These are not live product IDs.

- Starter: `pdt_0NtdqsP488KyEegQEVLn0` — USD 6
- Pro: `pdt_0Ntdr5hje6ARWE2B4vuub` — USD 14
- Enterprise: `pdt_0NtdrBSx1kcNkf7DLSE1X` — USD 26

## Work required before activation

- Create and verify separate Dodo test and live monthly recurring products for the existing USD Starter, Pro and Enterprise prices. Confirm merchant eligibility, product pricing, tax and payout terms in the Dodo account. Keep API keys and webhook secrets in server-side secret storage, never source control or chat.
- Design durable, uniquely constrained checkout attempts and provider subscription/payment/event mappings, with tenant binding and transactional, idempotent processing. An interrupted or repeated checkout must not create duplicate recurring mandates. Reconcile uncertain provider responses rather than blindly retrying.
- Integrate checkout with the seven-day no-card trial and its existing prepay invoice. Reconcile Dodo's recurring start date with the MYLA paid period; do not shorten a trial or permit duplicate payment via another gateway. Provide explicit consent to recurring charges.
- Verify webhook signatures and timestamps on raw bytes; persist event IDs and process atomically or through a durable queue. Verify the authoritative provider payment, subscription, product, currency, amount, tenant binding and period before settling an invoice. Handle retries, duplicates, out-of-order events, refunds, disputes and delayed delivery safely.
- Integrate renewal, failure, grace, cancellation, payment-method management, plan changes and gateway switching with the provider and existing billing cron. In particular, local cancellation must not leave a live Dodo mandate charging the customer. Avoid local and Dodo renewal flows billing the same period.
- Add least-privilege RLS/schema changes, owner/admin-only APIs and UI, feature flags defaulting off, and tests for tenant isolation, races, retries, trial, cancellation, plan changes and duplicate charges. Run realistic sandbox end-to-end tests and reconcile before any live activation.

The current billing implementation assumes Paynow/DPO in gateway enums, invoice generation, plan changes, cancellation and cron. Adding a checkout button alone would risk charging customers without correctly maintaining their subscription. Integration requires coordinated changes, not merely the verifier.

## Local rail-guard prototype

`scripts/fixtures/billing-rail-guard.sql` and `scripts/billing-rail-guard-db-qa.ts` are **local-only**. The fixture enforces one unresolved rail reservation per organization, blocks ambiguous checkout/cancellation outcomes indefinitely, and uses versioned state transitions to reject stale workers. The local PGlite checks cover competing reservations, tenant separation, unknown outcomes, cancellation fencing, stale transitions, rollback and authenticated-role denial. They are not multi-connection load tests and do not exercise the real gateways.

This guard is not wired into the application and provides **no protection in production**. Before a deployable design exists, all Paynow, Dodo and existing DPO initiation/renewal/cancellation paths must participate, and legacy open checkout links and recurring mandates must be inventoried and reconciled before enforcement. A trusted provider-specific reconciler must establish that a link is no longer payable and a mandate cannot charge before a reservation is resolved. A cancellation scheduled for period end is not proof that cancellation is effective. Existing Paynow links may remain payable even after an invoice is locally marked cancelled. Durable recovery, audit records, authenticated external-provider proof and a safe migration/rollout strategy remain to be designed and tested. Database locks cannot undo a charge already made externally.

## Settlement policy work (not wired)

`src/lib/dodo-settlement-policy.ts` is a conservative, side-effect-free precondition check, with isolated tests in `scripts/dodo-settlement-policy-qa.ts`. It rejects cross-tenant/plan matches, unpaid-rail mismatches, wrong amounts and periods, overlapping invoices, cancelled subscriptions and payments whose provider period starts before the trial ends. A normal renewal must continue a known period exactly. This is deliberately fail-closed and is not an atomic settlement implementation or replay handler. Production processing must repeat the authoritative checks within a shared transaction and account for legitimate late payments and grace-period recovery; rejecting them for review is safer than silently extending access.

The tested Dodo sandbox checkout started its provider billing period immediately. Therefore this test does **not** demonstrate that a prepaid subscription can start at the end of MYLA's seven-day trial. Before exposing Dodo checkout during the trial, establish and test a provider-supported way to align the first recurring period without charging twice or cutting short the trial; otherwise block that checkout until the trial has ended. Never assume a Dodo test product's own trial substitutes for MYLA's no-card trial.

## Existing checkout-link safety change (working tree only)

`billing.ts` now refuses to reissue an already-initiated pending invoice on a different rail. The gateway-preference route checks for an already-recorded provider link or token before changing the preference. The focused mocked tests exercise both the route and the invoice helper. This is intentionally conservative: customer support/provider reconciliation is needed for an existing external checkout because locally cancelling an invoice cannot revoke a Paynow link.

This change has **not been deployed** and is **not a complete cross-rail lock**: simultaneous requests, a provider create timeout before the token is recorded, already-cancelled historical invoices, existing recurring mandates, and the route's non-transactional preference/invoice writes still require the shared durable protocol. It must not be used to justify live Dodo checkout.

## Further provider and Paynow observations

Dodo documents a per-checkout `subscription_data.trial_period_days` override, with the first recurring charge deferred until that trial ends, and separately documents updating a subscription's `next_billing_date` to a future instant. See https://docs.dodopayments.com/features/subscription and https://docs.dodopayments.com/developer-resources/subscription-integration-guide. These are candidate mechanisms, **not verified solutions** for MYLA: a day-count trial started partway through MYLA's trial may not align to the exact trial end, checkout authorization is not an early payment, and date updates or paid trials require separate test-mode validation and explicit customer consent. MYLA's existing no-card trial remains unchanged.

The working-tree change to `markWebhookProcessed` now fails when acknowledgement cannot be saved, so the webhook route can return an error instead of silently acknowledging an unrecorded outcome. Mocked tests cover a pending Paynow poll, retry after acknowledgement failure, duplicate delivery and an invalid signature. These checks do not make the existing invoice/subscription updates atomic; in particular, a failure after the invoice is marked paid but before subscription activation remains a separate critical gap.

DPO card revocation currently clears local tokens even when the provider request fails. The Dodo/Paynow rollout must not treat that as proof that an existing DPO mandate is revoked. Preserve provider identifiers and design durable, auditable reconciliation of ambiguous revocations before allowing a cross-rail switch; do not automatically assume a failed or timed-out external mutation was not applied.

## Opt-in atomic settlement implementation — not deployed

`20261203000000_billing_atomic_settlement.sql` adds a service-role-only transaction for existing verified Paynow/DPO invoices, including invoice, subscription, optional plan-change and settlement claim updates. The handler in `billing-lifecycle.ts` calls it only when `BILLING_ATOMIC_SETTLEMENT_ENABLED=true`; the default continues using the existing path, and RPC failure never falls back to non-atomic writes. The migration has not been applied and the flag has not been enabled. Dodo does **not** use this transaction yet.

Local PGlite and mocked adapter checks cover rollback, replay, changed payment reference, a stale verified invoice snapshot, cross-tenant and wrong-provider rejection, overlapping paid periods, trial preservation, plan-adjustment rollback and success, DPO token updates, access restriction, and opt-in/fail-closed behavior. These use a simplified local schema and PGlite, not a real concurrent PostgreSQL integration or production data. Legacy paid invoices lacking claims are held for manual reconciliation rather than silently reactivated; deployments must account for old callbacks. A database transaction cannot prevent the provider charge itself. Checkout reservations, every gateway's renewal and cancellation, historical payment links/mandates, provider-verified Dodo settlement, and reconciliation all remain release blockers.

## Dodo atomic billing adapter — not deployed or connected

`20261204000000_dodo_atomic_settlement.sql` adds Dodo gateway constraints, an authorized invoice-period mapping, and a service-only atomic transaction for verified **live** Dodo payments. It checks the bound workspace, live attempt, subscription/product/plan, exact mapped period and base amount; takes the subscription lock used by the opt-in Paynow/DPO settlement; and commits the payment claim, invoice, test-independent attempt and subscription together. Replays are checked against the original claim. Sandbox attempts cannot settle real invoices. `src/lib/dodo-live-billing-store.ts` adapts `reconcileDodoPayment` to that transaction, but requires both `DODO_LIVE_BILLING_ENABLED=true` and `BILLING_ATOMIC_SETTLEMENT_ENABLED=true`. Neither migration nor flag has been deployed or enabled, and there is no live webhook or checkout connected to this adapter.

Isolated PGlite/mocked tests cover provider reconciliation to the SQL transaction, trial preservation, rollback, identity and amount mismatches, duplicate payments, overlapping Paynow invoices, and role restrictions. They are not multi-connection PostgreSQL concurrency tests, nor actual live payments. The system still needs durable authorization and creation of mapped periods, a safe live checkout and verified webhook intake, provider mandate cancellation, renewal/failure processing, complete cross-gateway fencing and legacy reconciliation, along with end-to-end tests. Do not enable either flag in production until those are completed and reviewed.

## Gated checkout guard and live webhook — not deployed

`20261205000000_billing_checkout_guard.sql` adds a service-only, one-unresolved-attempt-per-workspace checkout fence. Reservation rejects recorded overlapping links even for locally cancelled invoices, retained DPO tokens and unresolved live Dodo attempts; unknown outcomes remain blocked. The ordinary Paynow/DPO checkout route uses it only with `BILLING_RAIL_GUARD_ENABLED=true`, and never falls back to an unguarded request if reservation fails. The flag is off and the migration has not been applied. A limited, gated Dodo-terminal reconciliation path has since been added (see below), but Paynow/DPO and ambiguous checkouts have no safe release path. This means enabling it now could leave customers unable to start later payments.

`/api/webhooks/dodo/live` is a separate, disabled live endpoint with separate credentials. It verifies the signature, durably records a minimized event, fetches provider payment/subscription details, and calls the gated atomic Dodo settlement adapter for `payment.succeeded`. Verified subscription observations and confirmed payment failures can update limited lifecycle state; renewal invoice mapping, complete guard release and provider end-to-end verification remain incomplete. Enabling the endpoint requires all three explicit flags (`DODO_LIVE_BILLING_ENABLED`, `BILLING_ATOMIC_SETTLEMENT_ENABLED`, `BILLING_RAIL_GUARD_ENABLED`) as well as correctly scoped live secrets, but flags alone do not make the integration safe or complete. The existing test endpoint remains separate.

Local checks cover authorization, competing reservation attempts in PGlite, old links, recurring tokens, ambiguous calls, signatures, duplicate webhook deliveries and mocked database failures. These are not multi-connection concurrency/load tests or live-provider tests. The Dodo live checkout entry point, authoritative period authorization and alignment, automatic renewal paths, comprehensive release/reconciliation, real legacy provider sessions, and complete cross-gateway coordination remain **incomplete**. Do not enable the flags or deploy the migrations until those blockers are resolved.


## Lifecycle and cancellation work (not deployed)

`20261206000000_dodo_lifecycle.sql` and `dodo-live-events.ts` now record authenticated provider subscription state without granting access on `subscription.active`. Confirmed failed renewals can apply the existing three-day grace when a matching overdue invoice exists; current paid access is preserved, and terminal cancellation preserves an unexpired paid period. The Dodo cancellation route schedules cancellation at the provider, re-reads the subscription, and keeps the checkout fence. The legacy billing sweep skips Dodo renewals so it does not create a Paynow invoice, and locks a scheduled cancellation pending provider confirmation at period end. These paths are gated off and have only isolated mocked/PGlite tests.

A complete rollout is still blocked: there is no live Dodo checkout entry point, no comprehensive release/reconciliation of existing guard records, no creation of future mapped renewal invoices, and no full test of real provider retries, cancellation, renewal or concurrent gateway switching. The exact provider period needs alignment with MYLA's trial and invoices; sending a customer to checkout before that is established could take money that cannot be applied correctly. Do not deploy migrations or enable live flags.


## Gated terminal Dodo reconciliation — not deployed

`20261207000000_dodo_guard_reconciliation.sql` adds a guard binding and an atomic release for an identified, terminal live Dodo mandate. The separately opt-in admin-only `billing/dodo-reconcile` endpoint (`DODO_GUARD_RECONCILIATION_ENABLED` is off by default) fetches and verifies provider subscription state twice, exhausts bounded payment pages, rejects unknown, processing, refunded or disputed payments, and requires every successful provider payment to match a persisted claim. It holds the fence while paid access remains active or a mapped invoice is unsettled. The database rechecks tenant, attempt, invoice and guard binding under locks before closing the attempt and releasing the fence.

This is intentionally narrow and not production-verified. Empty or ambiguous provider payment histories, unmatched claims, uncertain checkouts without subscription IDs, Paynow and DPO links/mandates, and records not bound to a guard remain blocked for review. Provider pagination consistency and delayed payment behavior must be validated with the real sandbox and PostgreSQL concurrency tests. Live checkout, renewal-invoice creation and cross-rail rollout are still missing; do not enable the flags or deploy these migrations.
