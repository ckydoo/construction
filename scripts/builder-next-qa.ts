/* The smaller problems found while testing as a builder on 27 December 2026. */
import assert from 'node:assert/strict';
import { round2 } from '../src/lib/round';
import { sellingRate, documentRows, withContingency, quotePrice } from '../src/lib/quote-pricing';
import { statusStep } from '../src/lib/status-step';
import { draftInvoiceRows } from '../src/lib/late-invoices';
import { homeTasks } from '../src/lib/my-work';
import { approvedByJob, contractWithVariations } from '../src/lib/contract-value';
import { pricedWork, suggestedRelease } from '../src/lib/job-finance';
import { financialTotalsPatch, normaliseLines, withNetPay } from '../src/lib/financial';
import { payLine, staffLines, netOf, isPerPerson, payslipModel } from '../src/lib/payslip';
import { recordInvariantErrors } from '../src/lib/record-invariants';
import { validateFields } from '../src/lib/field-validation';
import { RESOURCE_MAP } from '../src/lib/resources';

// Half a cent goes up, either side of zero, and large sums are left alone.
assert.deepEqual([12.5 * 1.15, 1.005, 2.675, -14.375, 0, -0.001, 123456789.12, 9999999999.99].map(round2), [14.38, 1.01, 2.68, -14.38, 0, 0, 123456789.12, 9999999999.99]);
assert.equal(sellingRate({ unitPrice: 12.5 }, 15), 14.38);
// A line saved before the change can still be saved again.
const items = { fields: [{ key: 'items', label: 'Items', type: 'items' }] } as any;
assert.equal(validateFields(items, { items: [{ description: 'x', qty: 1.15, unitPrice: 12.5, total: 14.37 }] }).ok, true);
assert.equal(validateFields(items, { items: [{ description: 'x', qty: 1, unitPrice: 12.5, total: 12.6 }] }).ok, false);

// The next step is a button, and only for those who may take it.
assert.equal(statusStep('arInvoices', 'DRAFT', 'OWNER')?.to, 'ISSUED');
assert.equal(statusStep('arInvoices', 'ISSUED', 'OWNER'), null);
assert.equal(statusStep('purchaseOrders', 'DRAFT', 'PROCUREMENT')?.to, 'PENDING_APPROVAL');
assert.equal(statusStep('timesheets', 'REJECTED', 'SITE_ENGINEER')?.to, 'SUBMITTED');
assert.equal(statusStep('clients', 'DRAFT', 'OWNER'), null);

// Drafts are remembered on Home.
const names = { client: () => 'Chivero High', project: () => 'Hall' };
const drafts = draftInvoiceRows([{ id: 'a', number: 'INV-1', status: 'DRAFT', total: 6823.64, clientId: 'c' }, { id: 'b', status: 'ISSUED', total: 5 }, { id: 'c', status: 'DRAFT', total: 0 }], names, 'USD');
assert.equal(drafts.length, 1);
const task = homeTasks({ items: [], late: [], drafts, base: 'USD', toBase: (n: number) => n, format: (n: number) => `US$${n}` })[0];
assert.equal(task.title, 'Send Chivero High an invoice for US$6823.64');
assert.equal(task.href, '/m/arInvoices?open=a');

// One contract value everywhere, never for someone who may not see it.
const approved = approvedByJob([{ projectId: 'p', status: 'APPROVED', amount: 552 }, { projectId: 'p', status: 'SUBMITTED', amount: 99 }]);
assert.equal(contractWithVariations({ id: 'p', contractValue: 23612.2 }, approved), 24164.2);
assert.equal(contractWithVariations({ id: 'p' }, approved), null);

// The section without a name reads the same for the builder and the client.
const lines = normaliseLines([{ description: 'Walls', qty: 1, unitPrice: 1000 }]);
const heading = (l: any) => (documentRows(l).find(r => r.kind === 'heading') as any)?.text;
const priced = withContingency(quotePrice(lines, 0, 5), 5);
assert.equal(heading(priced), 'Work');
assert.equal(heading(normaliseLines([{ description: 'Walls', qty: 1, unitPrice: 1000 }, { description: 'Roof', qty: 1, unitPrice: 1, section: 'Roof' }])), 'Other work');
const work = pricedWork({ id: 'p', contractValue: 1050 }, [{ kind: 'Prime contract', status: 'ACTIVE', items: priced }], []);
assert.deepEqual(work.map(w => w.name), ['Work', 'Contingency']);

// Half the retention first, then the rest.
const r = { held: 1000, released: 0, drafted: 0, left: 1000, pct: 10, finalDate: null, due: 0, months: 6 };
assert.equal(suggestedRelease(r), 500);
assert.equal(suggestedRelease({ ...r, released: 500, left: 500 }), 500);
assert.equal(suggestedRelease({ ...r, due: 1000 }), 1000);
assert.equal(suggestedRelease({ ...r, drafted: 1000 }), 0);

// Pay per person adds up, and nobody's deductions exceed their pay.
const staff = staffLines([], [{ name: 'Rudo', basicSalary: 800, status: 'ACTIVE' }, { name: 'Left', basicSalary: 1, status: 'TERMINATED' }, { name: 'Zig', currency: 'ZWG', status: 'ACTIVE' }], 'USD');
assert.deepEqual([staff.lines.length, staff.otherCurrency], [1, 1]);
const pay = normaliseLines([{ ...staff.lines[0], deduction: 96.5 }, payLine('Tendai', 500, 20)]);
assert.ok(isPerPerson(pay));
assert.equal(netOf(pay[0]), 703.5);
const totals: any = withNetPay('payRuns', financialTotalsPatch('payRuns', {}, pay));
assert.deepEqual([totals.grossPay, totals.deductions, totals.netPay, totals.headcount], [1300, 116.5, 1183.5, 2]);
assert.equal(financialTotalsPatch('payRuns', { deductions: 50 }, normaliseLines([{ description: 'All', qty: 1, unitPrice: 9 }])).deductions, undefined);
assert.match(recordInvariantErrors('payRuns', { items: [payLine('Tendai', 10, 20)] }).items, /Tendai/);
assert.equal(validateFields(RESOURCE_MAP.payRuns, { name: 'Dec', items: pay }).ok, true);
const slip = payslipModel({ number: 'PAY-1', facts: [], more: [], signatures: [{ title: 'For us', name: '' }], row: {} } as any, pay[0], 0, (v: number) => v.toFixed(2));
assert.deepEqual(slip.totals.map(t => t.value), ['800.00', '-96.50', '703.50']);
console.log('builder-next-qa passed');
