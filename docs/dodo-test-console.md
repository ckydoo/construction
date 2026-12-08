# Dodo test console (work in progress)

**Not deployed. Not a real billing integration.** This is a separately gated test-mode console that can exercise Dodo's test checkout, signed webhooks and scheduled cancellation without settling MYLA invoices, changing subscription entitlement, or touching Paynow. It is an intermediate validation tool, not a substitute for the requested full billing integration. Actual Dodo API calls and browser testing have not been performed.

## Current implementation

- `src/app/[org]/billing/dodo-test/page.tsx` is the explicitly labelled sandbox console. `GET/POST /api/[org]/billing/dodo-test` require the workspace Owner/Admin, exact allowed organization, feature flag, and same-origin JSON for mutations.
- `POST /api/webhooks/dodo` verifies a signed raw request, stores a minimized payload, fetches current provider state, and idempotently records **test observations only**. Unsupported events fail closed. It is disabled unless every sandbox setting is present.
- `20261202000000_dodo_billing_staging.sql` creates isolated attempt, inbox and test-payment tables with restrictive RLS and a service-only test observation function. It has not been applied. It also creates a separate future payment-claim table; no test operation touches `billing_invoices` or `billing_subscriptions`.
- One open attempt per organization prevents duplicate checkout; timeouts are marked unknown and block retries. Scheduled cancellation is verified against Dodo. A terminal test subscription can be archived; unknown sessions are not automatically discarded.
- Local exact-tree build/TypeScript and targeted mocked route, signature, reconciliation and PGlite database tests passed. No end-to-end Dodo, signed-in browser or production tests have run.

## Configuration for future isolated testing — do not set yet

A dedicated test workspace/environment must be selected and the code/migration reviewed and deployed first. Then add these server-side variables in the intended Vercel environment and redeploy:

- `DODO_SANDBOX_ENABLED=true`
- `DODO_SANDBOX_ORG_ID` — UUID of the single authorized test workspace
- `DODO_SANDBOX_ORIGIN` — exact HTTPS origin used to access the console (no path or trailing slash)
- `DODO_TEST_API_KEY` — test-mode Dodo API key; must start `dodo_test_` (sensitive)
- `DODO_TEST_WEBHOOK_SECRET` — test webhook signing secret (sensitive)
- `DODO_TEST_PRODUCT_STARTER`, `DODO_TEST_PRODUCT_PRO`, `DODO_TEST_PRODUCT_ENTERPRISE` — test product IDs

Do not send secrets in chat or commit them. The actual endpoint for the chosen deployment must be configured in Dodo; the user has already registered a test endpoint for the production domain but it should remain paused until deployment and configuration are verified. Subscribe only to events the test processor supports (`payment.succeeded`, and `subscription.active`, `subscription.updated`, `subscription.past_due`, `subscription.on_hold`, `subscription.paused`, `subscription.unpaused`, `subscription.renewed`, `subscription.cancelled`, `subscription.failed`, `subscription.expired`). Unsupported event types intentionally receive 503 rather than being silently discarded.

## Open issues

Product details, tax, metadata propagation and payment `service_periods` have not been checked with real Dodo test responses; strict checks may reject a valid provider response. Webhook retry and eventual delivery, test cancellation, inaccessible/expired sessions, alternate browser origins, browser redirect and test-account roles need real end-to-end verification. An unknown checkout remains blocked until manually reconciled; there is no automated recovery for a timed-out create request. This console cannot validate or provide production entitlement, real billing cancellation, gateway switching, plan changes, cron behavior, cross-provider locking or trial/prepay alignment.
