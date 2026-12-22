# Dodo card subscriptions

Automatic card payments (monthly, and quarterly or annual when switched on) for companies in any country. Companies in Zimbabwe can choose Paynow instead.

**Status: switched on 2026-12-21, first real payment not yet checked.** It has been tested only against a fake Dodo that follows the public documentation, never against Dodo itself.

## How it works

- **Who sees it.** Every workspace sees "Subscribe to (package) by card" in Billing once the switch is on. Paynow is offered as well when the workspace country is `ZW`, `ZWE`, `Zimbabwe` or blank, and refused elsewhere. If cards are switched off, Paynow stands in everywhere so nobody is left without a way to pay.
- **Webhooks only announce a change.** Every webhook, return from checkout and daily sweep runs the same `syncDodoSubscription` (`src/lib/dodo-billing.ts`): read the subscription and its payments from Dodo's API, record each successful payment once, then apply the access rules. A lost webhook is caught by the next sweep.
- **Dodo decides the billing dates.** A payment creates one paid invoice with the dates Dodo reports. The amount before tax must equal a MYLA plan price; anything else is refused and logged to `monitor_events`.
- **Time already covered is respected.** The remaining trial or paid days are sent to Dodo as a free period. Dodo counts whole days, so the customer may gain up to two days and never loses any.
- **An active subscription is not proof of payment.** A locked workspace unlocks only when a payment succeeds.
- **Failed renewals** make the workspace read-only for three days, then lock it. The customer updates their card in Billing. If Dodo cannot be reached, nobody is locked.
- **Preventing double payments.** Before any payment page opens, by card or Paynow, Myla asks Paynow about pages the workspace opened earlier. A paid one is recorded and nothing new starts; one still processing, or an unclear answer, means wait. An unpaid Paynow page is reused, and two presses at once open one page. The daily sweep and the return from Paynow make the same check, so a lost notification does not lock a customer who paid. A second card subscription is stopped from renewing. What cannot be prevented (a customer completing two pages that were already open) is recorded, reported to the operator and refunded by hand.
- **Choosing a package.** Until something is paid (trial, overdue, locked or cancelled), Billing has a "Pay for" button on every package. The workspace moves to that package once the card is added or the Paynow invoice is paid. An unpaid Paynow invoice is repriced, or replaced if its payment page was already opened.
- **Plan changes** are available after the first card payment. Upgrades charge the difference for the days left. Downgrades start at the next billing date.
- **Billing periods.** Quarterly costs 10% less and annual costs ten months. The prices are in `src/lib/billing-plans.ts` and again in `settle_dodo_payment`, which refuses a price that belongs to another period. The period is kept as `metadata.term` on the invoice and subscription; no value means monthly.
  - *Paying.* The period can be picked for any full payment, including a Paynow renewal. A Paynow renewal invoice uses the last period paid for unless the customer picks another.
  - *Card customers* switch period at the next billing date, with nothing charged on the day. A package change and a period change cannot both be waiting.
  - *Upgrades* charge the difference for the days left in the quarter or year.
  - *Reminder.* Card customers on a longer period are told up to seven days before a renewal charge.
- **One provider at a time.** Starting a card subscription cancels unpaid Paynow invoices here. A Paynow link that was already open can still be paid; the money is recorded and flagged for a possible refund.
- **Switching.** Paynow to card: the card is first charged when the time already paid for ends. If the customer pays with Paynow while a card page is open and then finishes both, the first card charge is moved to the end of the Paynow month. Card to Paynow: cancel the card subscription, then pay with Paynow when the covered time ends. Billing warns when both payment pages have been opened.

## Settings

| Name | Value |
|---|---|
| `DODO_LIVE_API_KEY`, `DODO_LIVE_WEBHOOK_SECRET` | Secrets from Dodo live mode |
| `DODO_LIVE_PRODUCT_STARTER`, `_PRO`, `_ENTERPRISE` | Live product IDs: monthly, USD 6, 14 and 26, tax exclusive, no trial, no discount |
| `DODO_LIVE_PRODUCT_<PLAN>_QUARTERLY`, `_ANNUAL` | Six more product IDs: 16.20 / 37.80 / 70.20 every 3 months, 60 / 140 / 260 every year, subscription period 20 years. A period is offered by card only when all three of its IDs are set |
| `BILLING_TERMS_ENABLED` | `true` offers quarterly and annual payment, by card and Paynow |
| `DODO_LIVE_BILLING_ENABLED` | `true` lets new customers subscribe |

Turning `DODO_LIVE_BILLING_ENABLED` off stops new subscriptions only. Existing ones keep syncing and can still be cancelled while the other five are set, so do not remove those once a customer has subscribed.

The webhook address is `https://myla.co.zw/api/webhooks/dodo/live`.

To try it against Dodo's test mode, run the app locally with a **separate** database, `DODO_BILLING_TEST_MODE=true` and the `DODO_TEST_*` settings. Test mode is refused on Vercel because every deployment there shares the live database.

## Switching on

Steps 1 to 4 were done on 2026-12-21. Step 5 is still open.

1. Apply `supabase/migrations/20261222000000_dodo_subscriptions.sql` to the live database. Do not use `supabase db push`; see `SUPABASE.md`.
2. Set the five credentials for Production and register the webhook.
3. Confirm that Dodo has approved both `myla.co.zw` and `app.myla.co.zw`.
4. Set `DODO_LIVE_BILLING_ENABLED=true` and redeploy.
5. Make one real payment from a workspace that is not complimentary. Check the invoice, the dates in Billing, and cancellation.

### Quarterly and annual

1. Apply `supabase/migrations/20261225000000_billing_terms.sql`. It replaces one function and changes no data.
2. Add the six product IDs for Production.
3. Set `BILLING_TERMS_ENABLED=true` and redeploy.

Setting it back to `false` stops new choices only. Customers already on a longer period keep renewing, so leave the migration and product IDs in place.

## Known limits

- These details follow Dodo's documentation and need confirming on the first real payment: the paid period on a payment made after a free period, moving the first charge date, and how a scheduled downgrade is reported.
- Two subscriptions for one workspace, a payment that does not match, and refunds of an extra charge need a person. They appear in `monitor_events` with source `dodo-billing`.
- A refund marks the invoice refunded but does not remove access.
- The optional atomic Paynow settlement (`20261203000000`, not applied) accepts monthly prices only. Update it before switching it on with longer periods.
- Disputes are not handled automatically; follow them in Dodo.

## Tests

`npx tsx scripts/dodo-subscriptions-qa.ts` runs the real routes, webhook, sweep and every migration against an in-memory PostgreSQL and a fake Dodo.

The older sandbox console is separate; see `docs/dodo-test-console.md`.
