/* Where a first-time builder stopped on the test sheet: quotation, half invoice, part payment. */
import assert from 'node:assert/strict';
import { guideSteps, openQuotes } from '../src/lib/first-job';
import { draftInvoices, jobAttention } from '../src/lib/job-overview';
import { blankQuoteDraft, quoteTotals } from '../src/lib/quote-studio';
import { amountForInvoice } from '../src/lib/receipt-allocation';
import { receiptFormErrors } from '../src/lib/receipt-form-validation';

// A new quotation adds up to the prices that were typed.
const line = (description: string, unitPrice: number) => ({ ...blankQuoteDraft().items[0], description, qty: 1, unitPrice });
assert.equal(quoteTotals({ ...blankQuoteDraft(), items: [line('Materials', 1800), line('Labour', 1200)] }).total, 3000);

// A part payment follows the amount received, up to what the invoice needs.
assert.equal(amountForInvoice('1000', '1500.00'), '1000');
assert.equal(amountForInvoice('2000', '1500.00'), '1500.00');
assert.equal(amountForInvoice('', '1500.00'), '');
assert.equal(amountForInvoice('1,000', '1500.00'), '1,000', 'left for the form to refuse');
assert.equal(amountForInvoice('1000', ''), '1000');
const receipt = { name: 'Receipt', clientId: 'c', paymentDate: '2026-12-27', currency: 'USD', method: 'Cash' };
for (const amount of ['1000', '1500', '2000']) assert.deepEqual(receiptFormErrors({ ...receipt, amount }, [{ invoiceId: 'i', amount: amountForInvoice(amount, '1500.00') }]), {});

// The guide leads to the accepted quotation, not to an empty job or an invoice that cannot be saved.
const step = (counts: Record<string, number>, quotes: any[], id: string) => guideSteps(counts, openQuotes(quotes)).find(s => s.resource === id)!;
const sent = { id: 'q1', status: 'SUBMITTED', name: 'Boundary wall' }, draft = { id: 'q2', status: 'DRAFT' }, lost = { id: 'q3', status: 'LOST' };
assert.equal(step({ estimates: 1 }, [sent, draft, lost], 'projects').href, 'quotes/q1/edit?next=accept');
assert.equal(step({ estimates: 1 }, [draft], 'projects').href, 'quotes/q2/edit?next=accept');
assert.equal(step({ estimates: 2 }, [sent, { ...sent, id: 'q4' }], 'projects').href, 'm/estimates');
assert.equal(step({ estimates: 1 }, [lost], 'projects').href, 'm/projects?new=1');
assert.equal(step({ estimates: 1 }, [sent], 'arInvoices').cta, '');
assert.equal(step({}, [], 'arInvoices').cta, '');
assert.equal(step({ projects: 1 }, [], 'arInvoices').cta, 'Create invoice');

// The job page names the invoice waiting to be sent, to people who can send it.
const deposit = { id: 'i1', kind: 'DEPOSIT', status: 'DRAFT', total: 1500, number: 'INV-0001' };
assert.deepEqual(draftInvoices([deposit, { ...deposit, status: 'ISSUED' }, { ...deposit, total: 0 }]), [deposit]);
const see = (role: string) => jobAttention({ grouped: { arInvoices: [deposit] }, role, currency: 'USD', today: '2026-12-27', format: n => `$${n}`, day: String }).map(a => a.title);
assert.deepEqual(see('OWNER'), ['Send the deposit invoice, $1500']);
assert.deepEqual(see('CLIENT_EXTERNAL'), []);
console.log('builder sheet QA passed');
