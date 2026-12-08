# Dodo test console (work in progress)

**Deployed for the approved workspace on production hosting. Not a real billing integration.** This is a separately gated test-mode console that can exercise Dodo's test checkout, signed webhooks and scheduled cancellation without settling MYLA invoices, changing subscription entitlement, or touching Paynow. It is an intermediate validation tool, not a substitute for the requested full billing integration. A signed-in Starter sandbox checkout, payment observation and cancellation scheduling have been exercised. Final cancellation and future renewal behavior have not yet been verified.

## Current implementation

- `src/app/[org]/billing/dodo-test/page.tsx` is the explicitly labelled sandbox console. `GET/POST /api/[org]/billing/dodo-test` require the workspace Owner/Admin, exact allowed organization, feature flag, and same-origin JSON for mutations.
- `POST /api/webhooks/dodo` verifies a signed raw request, stores a minimized payload, fetches current provider state, and idempotently records **test observations only**. Unsupported events fail closed. It is disabled unless every sandbox setting is present.
- `20261202000000_dodo_billing_staging.sql` creates isolated attempt, inbox and test-payment tables with restrictive RLS and a service-only test observation function. It has been applied to the approved Supabase project. It also creates a separate future payment-claim table; no test operation touches `billing_invoices` or `billing_subscriptions`.
- One open attempt per organization prevents duplicate checkout; timeouts are marked unknown and block retries. Scheduled cancellation is verified against Dodo. A terminal test subscription can be archived; unknown sessions are not automatically discarded.
- Local exact-tree build/TypeScript and targeted mocked route, signature, reconciliation and PGlite database tests passed. No end-to-end Dodo, signed-in browser or production tests have run.

## Configuration for isolated testing

The approved workspace is configured on production hosting with test-only credentials. Changes to these server-side variables require a fresh deployment:

- `DODO_SANDBOX_ENABLED=true`
- `DODO_SANDBOX_ORG_ID` — UUID of the single authorized test workspace
- `DODO_SANDBOX_ORIGIN` — exact HTTPS origin used to access the console (no path or trailing slash)
- `DODO_TEST_API_KEY` — test-mode Dodo API key; must start `dodo_test_` (sensitive)
- `DODO_TEST_WEBHOOK_SECRET` — test webhook signing secret (sensitive)
- `DODO_TEST_PRODUCT_STARTER`, `DODO_TEST_PRODUCT_PRO`, `DODO_TEST_PRODUCT_ENTERPRISE` — test product IDs

Do not send secrets in chat or commit them. The actual endpoint for the chosen deployment must be configured in Dodo; the test endpoint on the production domain has delivered events successfully. Subscribe only to events the test processor supports (`payment.succeeded`, and `subscription.active`, `subscription.updated`, `subscription.past_due`, `subscription.on_hold`, `subscription.paused`, `subscription.unpaused`, `subscription.renewed`, `subscription.cancelled`, `subscription.failed`, `subscription.expired`). Unsupported event types intentionally receive 503 rather than being silently discarded.

## Open issues

Starter checkout and payment passed the current verification gate; Pro, Enterprise and other provider scenarios remain unverified. Strict checks may reject a valid provider response. Webhook retries, eventual cancellation, inaccessible or expired sessions, alternate browser origins and other account roles need real end-to-end verification. An unknown checkout remains blocked until manually reconciled; there is no automated recovery for a timed-out create request. This console cannot validate or provide production entitlement, real billing cancellation, gateway switching, plan changes, cron behavior, cross-provider locking or trial/prepay alignment.
