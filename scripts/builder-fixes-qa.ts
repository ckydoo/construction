/* The seven problems from the 27 December 2026 test as a Zimbabwean builder. */
import assert from 'node:assert/strict';
import { CONVERSION_RULES } from '../src/lib/conversions';
import { claimedProgress, jobFinance } from '../src/lib/job-finance';
import { isUncosted, labourCostFor, nextLabourCost } from '../src/lib/labour-cost';
import { orderBillDraft, orderDraft } from '../src/lib/linked-draft';
import { buildThreeWayMatch } from '../src/lib/three-way-match';

const cfg = { base: 'USD', enabled: ['USD', 'ZWG'], rates: { USD: 1, ZWG: 26 }, updatedAt: null } as any;
const line = (description: string, qty: number, unitPrice: number, more = {}) => ({ description, detail: '', qty, unitPrice, total: qty * unitPrice, ...more });

/* 1. The agreed terms survive without the Contracts section. */
const award = CONVERSION_RULES.find(r => r.id === 'quote-to-job')!;
assert.deepEqual(award.sourcePatch!({ depositPct: 30, retentionPct: 10 }), { status: 'AWARDED', depositPct: 30, retentionPct: 10 });
assert.deepEqual(award.sourcePatch!({}), { status: 'AWARDED' });
const finance = (g: any, source: any) => jobFinance({ project: { id: 'j', contractValue: 1000, currency: 'USD' }, source, grouped: g, cfg, today: '2026-12-27', showCost: true, taxRate: 0 });
let f = finance({}, { retentionPct: 10, items: [] });
assert.equal(f.retention.pct, 10); assert.equal(f.claim.retentionPct, 10);
f = finance({ contracts: [{ kind: 'Prime contract', status: 'ACTIVE', retentionPct: 5 }] }, { retentionPct: 10, items: [] });
assert.equal(f.retention.pct, 5, 'a contract still decides');

/* 2. Short deliveries. */
const order = { id: 'o', number: 'PO-1', status: 'PARTIALLY_RECEIVED', amount: 3800, currency: 'USD', vatPct: 0, items: [line('Bricks', 40, 95)] };
const match = (po: any, receipts: any[], bills: any[]) => buildThreeWayMatch({ org: 'x', cfg, purchaseOrders: [po], goodsReceipts: receipts.map((r, i) => ({ id: `g${i}`, status: 'RECEIVED', purchaseOrderId: 'o', ...r })), apBills: bills.map((b, i) => ({ id: `b${i}`, status: 'ISSUED', purchaseOrderId: 'o', vendorInvoiceNo: `I${i}`, currency: 'USD', ...b })) }).groups[0];
const short = [{ items: [line('bricks ', 30, 0)] }], TOO_MUCH = 'Billed for more than was delivered';
for (const bill of [{ total: 3800 }, { total: 3800, items: [line('Bricks', 40, 95)] }]) {
  const g = match(order, short, [bill]);
  assert.equal(g.billedNotReceived, 950); assert.equal(g.status, 'BLOCKED'); assert.ok(g.flags.includes(TOO_MUCH)); assert.ok(!g.flags.includes('Line quantities not captured')); assert.match(g.recommendation, /950\.00 USD/);
}
assert.ok(!match(order, short, [{ total: 2850, items: [line('Bricks', 30, 95)] }]).flags.includes(TOO_MUCH), 'billed for what came');
assert.ok(!match(order, short, [{ total: 2850 }]).flags.includes(TOO_MUCH));
assert.equal(match(order, [{ items: [line('Bricks', 30, 0)] }, { items: [line('Bricks', 10, 0)] }], [{ total: 3800 }]).status, 'MATCHED');
assert.ok(!match(order, [{ items: [line('Bricks', 40, 0)] }], [{ total: 4200 }]).flags.includes(TOO_MUCH), 'a higher price is a price difference');
assert.ok(match(order, [{ items: [line('Sand', 3, 0)] }], [{ total: 3800 }]).flags.includes('Line quantities not captured'));
assert.ok(match(order, [{ status: 'DISPUTED', items: [line('Bricks', 40, 0)] }], [{ total: 3800 }]).flags.includes('Billed before goods receipt'), 'a refused delivery does not count');
const vat = match({ ...order, amount: 4370, vatPct: 15 }, short, [{ total: 4370 }]); assert.equal(vat.billedNotReceived, 1092.5);

/* 3. Labour cost. */
const pay = { basicSalary: 572, currency: 'USD' };
assert.equal(labourCostFor({ regularHours: 44 }, pay, 'USD'), 132); assert.equal(labourCostFor({ regularHours: 44, overtimeHours: 4 }, pay, 'USD'), 150);
assert.equal(labourCostFor({ regularHours: 44 }, {}, 'USD'), null); assert.equal(labourCostFor({ regularHours: 44 }, pay, 'ZWG'), null); assert.equal(labourCostFor({}, pay, 'USD'), null);
assert.equal(nextLabourCost({}, null, 132, null), 132); assert.equal(nextLabourCost({ labourCost: 200 }, null, 132, null), 200);
assert.equal(nextLabourCost({ labourCost: 132 }, { labourCost: 132 }, 150, 132), 150, 'follows the hours'); assert.equal(nextLabourCost({ labourCost: 200 }, { labourCost: 200 }, 150, 132), 200, 'typed by hand');
assert.equal(isUncosted({ status: 'APPROVED', regularHours: 8 }), true); assert.equal(isUncosted({ status: 'SUBMITTED', regularHours: 8 }), false); assert.equal(isUncosted({ status: 'APPROVED', regularHours: 8, labourCost: 5 }), false);
assert.equal(finance({ timesheets: [{ status: 'APPROVED', regularHours: 8 }] }, null).uncosted, 1);

/* 5. Work done follows sent claims. */
const claim = (total: number, status: string, more = {}) => ({ id: `c${total}${status}`, kind: 'CLAIM', status, currency: 'USD', items: [line('Work', 1, total, { source: 'work' }), line('Less retention', 1, -10, { source: 'retention' })], ...more });
const done = (...c: any[]) => claimedProgress(finance({ arInvoices: c }, null), c, []);
assert.equal(done(claim(400, 'ISSUED')), 40); assert.equal(done(claim(400, 'ISSUED'), claim(600, 'DRAFT')), 40); assert.equal(done(claim(400, 'PAID'), claim(600, 'ISSUED')), 100); assert.equal(done(claim(999, 'ISSUED')), 99); assert.equal(done(claim(400, 'VOID')), 0);

/* 7. Request to order to bill. */
const request = { id: 'r', number: 'MR-1', name: 'Cement and sand', projectId: 'j', requiredDate: '2027-01-05', items: [line('Cement', 100, 11.5, { unit: 'bag' }), line('Sand', 6, 30)] };
const first = orderDraft(request, [], '2026-12-27')!;
assert.equal(first.amount, 1330); assert.equal(first.requisitionId, 'r'); assert.equal(first.items.length, 2); assert.equal(first.items[0].unit, 'bag'); assert.equal(first.deliveryDate, '2027-01-05');
const second = orderDraft(request, [{ status: 'DRAFT', items: [line('cement', 60, 11)] }, { status: 'CANCELLED', items: [line('Sand', 6, 30)] }], '2026-12-27')!;
assert.deepEqual(second.items.map((l: any) => [l.description, l.qty, l.total]), [['Cement', 40, 460], ['Sand', 6, 180]]);
assert.equal(orderDraft(request, [{ status: 'APPROVED', items: request.items }], '2026-12-27'), null);
const bill = orderBillDraft({ ...order, vatPct: 15 }, [{ id: 'g', status: 'RECEIVED', items: [line('Bricks', 30, 0)] }], [], '2026-12-27');
assert.deepEqual([bill.items[0].qty, bill.amount, bill.vatAmount, bill.total, bill.goodsReceiptId], [30, 2850, 427.5, 3277.5, 'g']);
const rest = orderBillDraft(order, [{ id: 'g', status: 'RECEIVED', items: [line('Bricks', 30, 0)] }, { id: 'h', status: 'RECEIVED', items: [line('Bricks', 10, 0)] }], [{ status: 'ISSUED', total: 2850, items: [line('Bricks', 30, 95)] }], '2026-12-27');
assert.deepEqual([rest.items[0].qty, rest.total, rest.goodsReceiptId], [10, 950, undefined]);
assert.equal(orderBillDraft({ id: 'o', amount: 500 }, [], [{ status: 'ISSUED', total: 200 }], '2026-12-27').total, 300, 'an order without lines');
console.log('builder fixes: all checks passed');
