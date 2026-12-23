/* Job costs, delivery and payment starting values, and the rules around them. Pure checks, no network. */
import assert from 'node:assert/strict';
import { computeJobProfitability } from '../src/lib/profitability';
import { billPaymentDraft, remainingLines } from '../src/lib/linked-draft';
import { normaliseLines, withBillTotal } from '../src/lib/financial';
import { validateFields } from '../src/lib/field-validation';
import { recordInvariantErrors } from '../src/lib/record-invariants';
import { RESOURCE_MAP } from '../src/lib/resources';
import { allowedStatusOptions, validateWorkflowTransition } from '../src/lib/workflow';

const cfg: any = { base: 'USD', rates: {} };
const cost = (more: any, project: any = {}) => computeJobProfitability({ org: 'x', project: { id: 'p', contractValue: 1000, ...project }, cfg, ...more });

// Approved time counts once: from approval, not again when posted, and not before or after.
for (const [status, want] of [['DRAFT', 0], ['SUBMITTED', 0], ['REJECTED', 0], ['APPROVED', 80], ['POSTED', 80]] as const)
  assert.equal(cost({ timesheets: [{ id: 't', status, labourCost: 80 }] }).actualCost, want, status);
assert.ok(cost({ timesheets: [{ id: 't', status: 'APPROVED', labourCost: null }] }).flags.includes('Approved time sheet without a labour cost'));

// A finished repair counts, unless a bill or claim that itself counts carries it.
const repair = { id: 'w', status: 'COMPLETE', cost: 50 };
for (const status of ['OPEN', 'IN_PROGRESS', 'PARTS_PENDING', 'CANCELLED']) assert.equal(cost({ workOrders: [{ ...repair, status }] }).actualCost, 0);
assert.deepEqual(cost({ workOrders: [repair] }).categories, [{ label: 'Repairs', value: 50 }]);
assert.equal(cost({ workOrders: [repair], apBills: [{ status: 'ISSUED', total: 60, workOrderId: 'w' }] }).actualCost, 60);
assert.equal(cost({ workOrders: [repair], apBills: [{ status: 'DRAFT', total: 60, workOrderId: 'w' }] }).actualCost, 50);
assert.equal(cost({ workOrders: [repair], apBills: [{ status: 'VOID', total: 60, workOrderId: 'w' }] }).actualCost, 50);
assert.equal(cost({ workOrders: [repair], apBills: [{ status: 'ISSUED', total: 60 }] }).actualCost, 110);
assert.equal(cost({ workOrders: [repair], expenses: [{ status: 'APPROVED', amount: 45, workOrderId: 'w' }] }).actualCost, 45);
// Paying a bill changes who is owed, never what the job cost.
for (const status of ['ISSUED', 'PARTIALLY_PAID', 'PAID']) assert.equal(cost({ apBills: [{ status, total: 60 }] }).actualCost, 60);
// A typed cost to date still wins, and the page says what is left out.
const typed = cost({ workOrders: [repair] }, { costToDate: 500 });
assert.deepEqual([typed.actualCost, typed.costNotIncluded, typed.flags.some(f => /not included/.test(f))], [500, 50, true]);
assert.equal(cost({ workOrders: [repair] }).costNotIncluded, 0);

// The stock item on a line survives a save.
const lines = [{ description: 'Cement', qty: 3, unit: 'bag', unitPrice: 0, total: 0, stockItemId: 's1' }];
assert.equal(validateFields(RESOURCE_MAP.goodsReceipts, { name: 'd', items: lines }).clean.items[0].stockItemId, 's1');
assert.ok(!('stockItemId' in normaliseLines([{ description: 'x', qty: 1 }])[0]));

// What is still to arrive.
const order = { items: [{ description: 'Cement', qty: 100, unit: 'bag', unitPrice: 12 }, { description: 'Steel', qty: 0.3 }, { description: 'Cement', qty: 10, unit: 'bag' }] };
const stock = [{ id: 's1', name: ' cement ', unit: 'bag' }, { id: 's2', name: 'Steel' }, { id: 's3', name: 'steel' }];
const left = remainingLines(order, [{ status: 'RECEIVED', items: [{ description: 'CEMENT', qty: 105 }, { description: 'Steel', qty: 0.1 }] }, { status: 'DISPUTED', items: [{ description: 'Steel', qty: 9 }] }], stock);
assert.deepEqual(left.map(l => [l.description, l.qty, l.stockItemId, l.unitPrice]), [['Steel', 0.2, undefined, 0], ['Cement', 5, 's1', 0]]);
assert.equal(remainingLines(order, [], [{ id: 's1', name: 'Cement', unit: 'kg' }])[0].stockItemId, undefined, 'another unit is not matched');
assert.deepEqual(remainingLines({ items: 'Qty 5 @ 10 USD' }, []), []);
const pay = billPaymentDraft({ id: 'b', number: 'BILL-1', status: 'PARTIALLY_PAID', total: 100, amountPaid: 40, currency: 'ZAR' }, '2026-12-22');
assert.deepEqual([pay.amount, pay.currency, pay.apBillId, pay.direction], [60, 'ZAR', 'b', 'PAYMENT']);
assert.deepEqual(validateFields(RESOURCE_MAP.payments, pay).errors, {});

// Only a supplier payment can be set to reversed; receipts keep their own action.
const all = RESOURCE_MAP.payments.statusOptions!;
assert.ok(allowedStatusOptions('payments', 'CLEARED', all, 'PAYMENT').includes('REVERSED'));
assert.ok(!allowedStatusOptions('payments', 'CLEARED', all, 'RECEIPT').includes('REVERSED'));
assert.deepEqual(allowedStatusOptions('payments', 'REVERSED', all, 'PAYMENT'), ['REVERSED']);
assert.equal(validateWorkflowTransition('payments', 'REVERSED', 'CLEARED', 'OWNER').ok, false);
assert.ok(recordInvariantErrors('payments', { status: 'REVERSED', direction: 'RECEIPT', amount: 5 }, 'CLEARED').status);
assert.ok(recordInvariantErrors('payments', { status: 'REVERSED', direction: 'PAYMENT', amount: 5 }, '').status);
assert.deepEqual(recordInvariantErrors('payments', { status: 'REVERSED', direction: 'PAYMENT', amount: 5 }, 'CLEARED'), {});
assert.ok(recordInvariantErrors('payments', { status: 'CLEARED', direction: 'RECEIPT', apBillId: 'b', amount: 5 }).apBillId);
// A bill typed with only a net amount still owes it. Typed totals and other records are left alone.
assert.equal(withBillTotal('apBills', { amount: 100, vatAmount: 5 } as any).total, 105);
assert.equal(withBillTotal('apBills', { amount: 100, total: 90 }).total, 90);
assert.equal((withBillTotal('arInvoices', { amount: 100 }) as any).total, undefined);
console.log('PASS linked records: approved time and finished repairs reach job cost once; typed costs are flagged; deliveries and payments start with what is left.');
