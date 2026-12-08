# Dodo Payments recurring subscriptions — implementation preparation

Status: **not integrated with real billing, not deployed, not ready for live payments**. A feature-flagged test console and test webhook processor exist in the working tree. They use Dodo test keys only and store isolated test observations; test payments never settle real invoices or change real subscriptions or access. The staging migration has not been applied. Existing Paynow and DPO flows are unchanged. The user has already created a test webhook for `https://myla.co.zw/api/webhooks/dodo`; leave it paused until the test code and migration are deployed and configured.

Local checks cover raw-body signatures, test-only checkout and cancellation requests, checkout reservation/concurrency and ambiguous-outcome handling, conservative product and payment matching, signed sandbox event processing, provider reconciliation (including delayed payment service periods and tax), plus isolated PGlite constraints and restricted table access. An exact baseline-plus-Dodo tree passed production build, TypeScript and targeted tests. Provider calls were mocked; actual Dodo end-to-end, browser and production testing have not been performed. Test checkout and cancellation are isolated from real Billing. A local-only SQL fixture and PGlite test exercise an atomic invoice/subscription/payment-claim update, including replay, rollback and trial preservation; this fixture is not a production migration. The existing Paynow and DPO paths do not share its locking protocol; race-safe cross-gateway settlement, actual subscription and invoice mapping, real billing cancellation, cron and lifecycle wiring still need implementation and verification.

Dodo's subscription guide documents hosted checkout and automatic renewal. Importantly, `subscription.active` can mean a payment method is authorized before a payment succeeds; it is not sufficient on its own to mark a MYLA invoice paid. Webhooks are signed over the raw body using Standard Webhooks; duplicate and out-of-order events require persistent handling.

Sources: https://docs.dodopayments.com/developer-resources/subscription-integration-guide and https://docs.dodopayments.com/developer-resources/webhooks

## User-provided product IDs

The user reports these are Dodo test-mode subscription products. Their recurrence settings and tax configuration have not been independently verified. Do not use them for checkout until the product configuration is verified.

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
