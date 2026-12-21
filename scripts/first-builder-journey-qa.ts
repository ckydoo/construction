/* Regressions found by walking Myla as a new builder. Pure checks, no network. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clientPricedLines, unitRate } from '../src/lib/client-pricing';
import { activityText, withoutIds } from '../src/lib/activity-text';
import { jobInvoiceDraft } from '../src/lib/job-invoice';
import { quoteAwardSourceIssues, quoteAwardScope } from '../src/lib/quote-award';
import { BUILT_IN_QUOTE_TEMPLATES, blankQuoteDraft, localDay, quoteDraftFromTemplate, quoteReadiness, quoteStepFor, quoteTotals, withDefaultDates } from '../src/lib/quote-studio';

const id = '883e16ef-3bdb-47fd-a13e-4cce8fbddca7';

// Clients never see cost and markup, and the lines still add up to the total.
for (const t of BUILT_IN_QUOTE_TEMPLATES) {
  for (const markup of [0, 7.5, 18, 33.3]) {
    const { lines, total, subtotal } = quoteTotals({ ...quoteDraftFromTemplate(t), markup });
    const priced = clientPricedLines(lines, total);
    assert.equal(priced.reduce((s, l) => s + Math.round(l.total * 100), 0), Math.round(total * 100));
    if (markup) assert.ok(priced.every((l, i) => l.total >= lines[i].total) && total > subtotal);
    else assert.deepEqual(priced, lines);
    for (const l of priced) assert.ok(Math.abs(l.qty * l.unitPrice - l.total) < 0.05, `${l.description}: ${l.qty} x ${l.unitPrice} is not ${l.total}`);
  }
}
const zero = [{ description: 'x', detail: '', qty: 1, unitPrice: 0, total: 0 }];
assert.equal(clientPricedLines(zero, 100), zero);
assert.match(unitRate(7.475, 'USD'), /7\.475/);

// A new quotation is dated, valid, and only needs a client, scope, lines and review.
const blank = blankQuoteDraft();
assert.equal(blank.submittedDate, localDay());
assert.equal(blank.validUntil, localDay(30));
assert.equal(localDay(30, '2026-12-21'), '2027-01-20');
assert.equal(withDefaultDates({ ...blank, noExpiry: true, validUntil: '' }).validUntil, '');
assert.equal(withDefaultDates({ ...blank, submittedDate: '2026-01-31', validUntil: '2026-02-05' }).validUntil, '2026-02-05');
const maintenance = BUILT_IN_QUOTE_TEMPLATES.find(t => /valid for 14 days/i.test(t.payload.scope))!;
assert.equal(quoteDraftFromTemplate(maintenance).validUntil, localDay(14));
assert.equal(quoteDraftFromTemplate(maintenance, { ...blank, validUntil: localDay(3) }).validUntil, localDay(3));
const ready = { ...quoteDraftFromTemplate(BUILT_IN_QUOTE_TEMPLATES[0]), clientId: 'c1' };
assert.deepEqual(Object.keys(quoteReadiness(ready)), ['submissionReviewed']);
assert.deepEqual(quoteReadiness({ ...ready, submissionReviewed: true }), {});
assert.deepEqual(['name', 'submittedDate', 'items', 'scope', 'submissionReviewed'].map(quoteStepFor), [1, 1, 2, 3, 4]);

// Awarding says what is missing before asking for acceptance details.
const quote = { status: 'DRAFT', submittedDate: '2026-12-21', submissionReviewed: true, clientId: 'c1', number: 'EST-1', scope: 'Roof' };
assert.deepEqual(quoteAwardSourceIssues(quote), []);
assert.equal(quoteAwardSourceIssues({ ...quote, submissionReviewed: false, submittedDate: '' }).length, 2);

// Ids stay in the audit trail and off the screen.
assert.equal(activityText(`Receipt ${id}; number PYM-0001; request ${id}`), 'Recorded receipt PYM-0001');
assert.equal(activityText(`Receipt ${id}; batch ${id}; request ${id}`), 'Matched a receipt to its invoices');
assert.equal(activityText('Converted EST-0001 → PRJ-0001'), 'Converted EST-0001 → PRJ-0001');
const scope = quoteAwardScope(quote, { method: 'VERBAL', acceptedBy: 'Client' }, 'Owner', id, '2026-12-21T10:00:00Z');
assert.ok(scope.includes(id) && !withoutIds(scope).includes(id) && withoutIds(scope).includes('recorded by: Owner;'));

// Deposits, then the balance.
const job = { id: 'p1', name: 'Roof', clientId: 'c1', currency: 'USD', contractValue: 1000 };
const left = (invoices: any[]) => (jobInvoiceDraft(job, invoices, 'a', 'b').items as any[])[0].total;
assert.equal(left([]), 1000);
assert.equal(left([{ amount: 300, currency: 'USD', status: 'PAID' }, { amount: 200, currency: 'USD', status: 'VOID' }]), 700);
assert.equal(left([{ amount: 1200, currency: 'USD', status: 'ISSUED' }]), 0);
assert.equal(left([{ amount: 300, currency: 'ZAR', status: 'ISSUED' }]), 0);

const dashboard = readFileSync('src/app/[org]/dashboard/page.tsx', 'utf8');
assert.ok(!dashboard.includes('`/${org}/clients`') && dashboard.includes('/m/clients?new=1'));
assert.ok(/\bCalculator\b/.test(readFileSync('src/components/lucide.ts', 'utf8')));
console.log('PASS: first builder journey (client prices, dates, award guidance, activity text, job invoices, links)');
