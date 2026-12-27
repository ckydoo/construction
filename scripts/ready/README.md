# Ready checks

Myla is ready for real builders when these ten everyday jobs can be finished on a
computer and on a phone, with the right amounts.

1. Start: sign up, set up the company, confirm the email
2. Quotation: add a client, price the work, email it
3. Win the job: accepted, job started, deposit invoice sent
4. Get paid: part payment, then the rest
5. Progress claim: claim, hold retention, release it
6. Extra work: variation approved, contract value and finish date move
7. Buying: order, short delivery, supplier's bill, pay it
8. Wages: approve a time sheet, pay the worker, see the cost on the job
9. Logins: site staff and clients see only what they should
10. Finish: close the job with warnings, see the final profit

A job fails only when it cannot be finished or shows a wrong amount. Smaller
things are printed under "for later" and do not fail anything.

```bash
scripts/ready/start.sh          # builds and starts a private copy, made-up data only
npm run ready                   # all ten jobs, both sizes, about two minutes
npm run ready -- phone --only 7,9
scripts/ready/stop.sh
```

`start.sh` needs PostgreSQL 16 or newer, plus `postgrest`, `auth` (Supabase Auth),
`mailpit` and `pdftotext` on the PATH. `.github/workflows/ready.yml` shows how to
get them, and runs the checks on every pull request. If Playwright's own browser is
not installed, set `READY_CHROMIUM` to a Chromium program.

The copy leaves out card payments (Dodo), and Paynow is switched off. Tenders,
subcontractors and council inspections are not on the list. Pictures of each step
are saved in `/tmp/myla-ready/shots`.
