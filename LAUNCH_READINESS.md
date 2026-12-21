# MYLA launch checklist

Checked 2026-12-21 against the code on `main`, the live site, Supabase and Vercel. The 2026-11-15 version is in the git history.

**DONE** means confirmed live. **BUILT** means in the code and tested, but not proven live. **OPEN** means still to do.

## Must close before a public launch

| Item | State | Who | What closes it |
| --- | --- | --- | --- |
| Backups | OPEN | Owner | Supabase's Free plan makes none. Follow the setup in [BACKUP_RESTORE.md](BACKUP_RESTORE.md). |
| Restore test | BUILT | Owner, then engineering | The check passes on a stand-in database. It needs one passing run against live. |
| Accountant sign-off | DEFERRED | Accountant | Left out for now by the owner on 2026-12-21; not done. Still needed: answers to the eight questions in the review pack. |
| "Tax invoice" heading | DEFERRED | Accountant, then engineering | Left out for now by the owner on 2026-12-21; not fixed. Invoices print "TAX INVOICE" when VAT is on, but do not come from a fiscal device. See below. |
| Terms and privacy notice | OPEN | Lawyer | Short pages are live at `/legal/terms` and `/legal/privacy`. They do not cover fees, refunds, liability, data ownership or transfers abroad. |
| Data protection registration | OPEN | Owner | Confirm with POTRAZ what registration or licence applies. Data is held in Ireland. |
| Paynow | Marked working by the owner | Owner | No successful payment is recorded in the database yet. Check the first customer payment. |
| Security review | OPEN | Independent reviewer | Scope is in [SECURITY_REVIEW_BACKUP_PLAN.md](SECURITY_REVIEW_BACKUP_PLAN.md). |
| Pilot | OPEN | Owner | Two or three builders, as in [DESIGN_PARTNER_PILOT.md](DESIGN_PARTNER_PILOT.md). |
| Final go or no-go | OPEN | Owner | Record the decision here. |

### The "Tax invoice" heading

ZIMRA requires VAT-registered operators to issue [fiscal tax invoices](https://www.zimra.co.zw/news/2240-fiscal-tax-) from a fiscal device. A [law firm's summary](https://www.mmmlawfirm.co.zw/taxes-in-zimbabwe-value-added-tax-changes-for-2026/) says that from 1 January 2026 the term "tax invoice" covers only those. MYLA's invoices carry no fiscal details and no client VAT number. Until the accountant answers, do not tell customers that MYLA produces valid tax invoices.

## Engineering

| Item | State | Evidence or gap |
| --- | --- | --- |
| Site, sign-in and database up | DONE | Live check 2026-12-21. |
| Daily billing and notification jobs | DONE | A success recorded on each of the last 20 days, and no errors. |
| Alerts when the site breaks | BUILT | `site-check.yml` checks hourly and opens an issue assigned to the owner. |
| Browser security headers | BUILT | Added in `next.config.mjs`; live after the next deploy. |
| Repo rebuilds the live database | DONE | See `SUPABASE.md`. |
| Known vulnerable packages | DONE | `npm audit` found none on 2026-12-21. |
| Automated checks | DONE | 79 of 81 `*-qa.ts` scripts pass offline. `isolation-qa.ts` needs live credentials. `user-copy-qa.ts` fails on out-of-date patterns and a missing browser. |
| Light load | DONE | 900 requests to three public pages, 20 at a time, all succeeded; 95% within 1.3 s. |
| Load on signed-in pages | OPEN | Not tested. Needs a test workspace. |
| Billing emails | PARTIAL | Trial started, trial ending, invoice ready and workspace locked were sent. Overdue and payment received have not been. |
| Receipts, allocation and reversal | DONE | Verified live in November. Simultaneous use by several people was tested only on a local database. |
| Roles and separation between companies | PARTIAL | 30 of 30 live checks passed on 2026-11-17. Not re-run since; not every role was covered. |
| Quote to job, lists updating, dates | PARTIAL | Checked live through the API. A person still needs to click through them once. |
| Quotation, order and statement PDFs | OPEN | Only invoices and quotations have been checked. |

## Security settings

| Item | State | Note |
| --- | --- | --- |
| Two-step sign-in | OPEN | No account uses it. |
| Leaked-password check | OPEN | Off in Supabase. |
| Unused database functions from the first build | Low risk | Supabase flags them as callable by anyone. The four inspected refuse callers who are not signed-in members. Remove them with the unused schemas after launch. |
| Email sender records (DKIM, SPF, DMARC) | PARTIAL | Checked in public DNS on 2026-12-21. Both Brevo DKIM keys resolve. DMARC is published but only monitors (`p=none`). There is no SPF record on myla.co.zw. |

## Running the service

| Item | State | Note |
| --- | --- | --- |
| Support address | OPEN | The site shows a personal Gmail address. myla.co.zw has no mail (MX) records, so an address such as support@myla.co.zw cannot receive email until a mailbox or forwarding is set up. |
| Incident steps | DONE | [LAUNCH_OPS.md](LAUNCH_OPS.md) section 4. |
| Weekly review of errors | OPEN | Steps in `LAUNCH_OPS.md` section 1. |

## Decided

- Dodo billing, for international customers, was picked up again by the owner on 2026-12-21. Until that work is finished, its live flags stay off and its migrations stay unapplied.
- The 42 billing emails cancelled in November stay cancelled.
