/* The five steps formal jobs need: a won tender keeps its terms, a certificate
 * can be certified for less, subcontractors have claims and retention, work can
 * be remeasured or taken out, and extra time moves the completion date. */
import assert from 'node:assert/strict';
import { CONVERSION_RULES, tenderLines } from '../src/lib/conversions';
import { extraDays, extraTimeChange } from '../src/lib/extra-time-days';
import { validateFields } from '../src/lib/field-validation';
import { claimAmountsEdited, claimBasis, claimSummaries, countedBudgets, costBySection, jobFinance, pctOf, pricedWork, workOutClaim } from '../src/lib/job-finance';
import { billCost, billRetention } from '../src/lib/payables';
import { RESOURCE_MAP } from '../src/lib/resources';
import { subcontractSummaries, workOutSubcontract } from '../src/lib/subcontracts';

const cfg: any = { base: 'USD', rates: {} };
const rule = (id: string) => CONVERSION_RULES.find(r => r.id === id)!;
const ctx: any = { today: '2027-01-10', taxRate: 0, addDays: () => '2027-01-17' };
const items = [
  { description: 'Dig', detail: '', qty: 40, unit: 'm3', unitPrice: 0.1575, total: 6.3, section: 'Foundations', itemNo: 'A1' },
  { description: 'Slab', detail: '', qty: 1, unitPrice: 9993.7, total: 9993.7, section: 'Foundations' },
  { description: 'Sheets', detail: '', qty: 1, unitPrice: 10000, total: 10000, section: 'Roof', provisional: true },
];

// 1. A won tender
{
  const tender = rule('quote-to-tender').build({ id: 'q', number: 'EST-1', name: 'Block', total: 20000, markup: 0, items, retentionPct: 10, depositPct: 15, submittedDate: '2027-01-01', currency: 'USD' }, ctx);
  assert.equal(tender.retentionPct, 10); assert.equal(tender.depositPct, 15);
  assert.equal(tender.closingDate, undefined, 'a quotation date is not a closing date'); assert.equal(tender.tenderNo, undefined);
  const contract = rule('tender-to-job').also![0].build({ ...tender, defectsPeriod: 12 }, { id: 'p' }, ctx);
  assert.deepEqual([contract.retentionPct, contract.depositPct, contract.defectsPeriod], [10, 15, 12]);
  assert.deepEqual(contract.items.map((l: any) => [l.section, l.itemNo, l.provisional, l.unitPrice]), [['Foundations', 'A1', undefined, 0.1575], ['Foundations', undefined, undefined, 9993.7], ['Roof', undefined, true, 10000]]);
  assert.ok(validateFields(RESOURCE_MAP.contracts, { ...contract, status: 'ACTIVE' }).ok);
  const changed = tenderLines({ items, bidValue: 19000, tenderNo: 'T9' }); assert.equal(changed.length, 1); assert.equal(changed[0].total, 19000, 'the bid decides the contract sum');
  // Without the Contracts section the tender itself holds the terms and lines.
  const f = jobFinance({ project: { id: 'p', contractValue: 20000 }, source: { ...tender, total: 20000 }, grouped: {}, cfg, today: '2027-01-10', showCost: false, taxRate: 0 });
  assert.deepEqual(f.work.map(w => w.name), ['Foundations', 'Roof']); assert.equal(f.claim.retentionPct, 10);
  assert.equal(rule('contract-to-certificate').when!({ kind: 'Subcontract' }), false); assert.equal(rule('contract-to-certificate').when!({ kind: 'Prime contract' }), true);
}

const project = { id: 'p', contractValue: 20000 };
const contract = { id: 'c', kind: 'Prime contract', status: 'ACTIVE', value: 20000, retentionPct: 10, items };
const basisOf = (certificates: any[], changeOrders: any[] = [], editing?: string) => claimBasis({ project, work: pricedWork(project, [contract], changeOrders), contracts: [contract], invoices: [], certificates, currency: 'USD', taxRate: 0, editing });

// 2. Certified for less than was claimed
{
  const asked = workOutClaim(basisOf([]), { 'work:Foundations': 100 });
  const cert: any = { id: 'k', status: 'SUBMITTED', certificateNo: 1, items: asked.lines, grossCertified: 10000, retentionHeld: 1000, netCertified: 9000 };
  const agreed = workOutClaim(basisOf([cert], [], 'k'), { 'work:Foundations': 7432.18 / 10000 * 100 });
  assert.deepEqual([agreed.claim, agreed.retention, agreed.net], [7432.18, 743.22, 6688.96], 'an amount comes back to the cent');
  const done: any = { ...cert, status: 'CERTIFIED', items: agreed.lines, claimedAmount: 10000, netCertified: agreed.net };
  assert.equal(basisOf([done]).rows[0].previous, 7432.18, 'the next claim starts from what was certified');
  const invoice = rule('certificate-to-invoice').build(done, ctx); assert.equal(invoice.items.reduce((t: number, l: any) => t + l.total, 0), agreed.net); assert.equal(invoice.kind, 'CLAIM');
  assert.equal(claimSummaries([], [done])[0].asked, 10000);
  assert.ok(claimAmountsEdited('paymentApps', cert, { grossCertified: 8000, netCertified: 7200 })?.grossCertified.includes('Certify a different amount'));
  assert.equal(claimAmountsEdited('paymentApps', cert, { ...cert, notes: 'Seen on site', grossCertified: '10000' }), null, 'other changes are still allowed');
  assert.equal(claimAmountsEdited('paymentApps', { items: [] }, { grossCertified: 5 }), null, 'a certificate typed by hand is not a claim');
}

// 3. Subcontractors
{
  const sub: any = { id: 's', kind: 'Subcontract', status: 'ACTIVE', counterparty: 'f', value: 5000, retentionPct: 10, name: 'Plumbing' };
  const bill = (work: number, held: number, more = {}) => ({ id: `b${work}${held}`, contractId: 's', status: 'ISSUED', total: work - held, amount: work - held, items: [...(work ? [{ description: 'Work', qty: 1, unitPrice: work, total: work }] : []), { description: 'Retention', qty: 1, unitPrice: -held, total: -held, source: 'retention' }], ...more });
  const one = bill(2000, 200, { amountPaid: 1800, status: 'PAID' }), two = bill(1000, 100), release = bill(0, -300);
  const sums = (bills: any[]) => subcontractSummaries([sub, { ...contract }], bills, new Map([['f', 'Pipes Ltd']]));
  const [s] = sums([one, two, { ...bill(900, 90), status: 'VOID' }]);
  assert.equal(sums([]).length, 1, 'the client’s contract is not a subcontract');
  assert.deepEqual([s.company, s.claimed, s.held, s.paid, s.toPay, s.claims], ['Pipes Ltd', 3000, 300, 1800, 900, 2]);
  assert.deepEqual(workOutSubcontract(s, 4000, 10), { previous: 3000, claim: 1000, retention: 100, net: 900 });
  const [after] = sums([one, two, release]); assert.deepEqual([after.claimed, after.held, after.toPay], [3000, 0, 1200]);
  assert.equal(billRetention(two), 100); assert.equal(billCost(two), 1000, 'the job carries the whole claim'); assert.equal(billCost(release), 0, 'a release is not a second cost');
  assert.equal(billCost({ total: 115, items: [{ total: 100 }] }), 115);
  const costs = costBySection({ project, work: pricedWork(project, [contract], []), budgets: [], changeOrders: [], purchaseOrders: [], apBills: [{ ...two, section: 'Roof' }, release], expenses: [], timesheets: [], workOrders: [], currency: 'USD', cfg });
  assert.equal(costs.find(c => c.name === 'Roof')!.cost, 1000); assert.equal(costs.reduce((t, c) => t + c.cost, 0), 1000);
}

// 4. Remeasured work, and work taken out
{
  const over = workOutClaim(basisOf([]), { 'work:Foundations': 120 }, { retentionPct: 250 });
  assert.equal(over.claim, 12000); assert.equal(over.retention, 12000, 'only progress may pass 100%');
  const out = { id: 'v', number: 'CO-1', name: 'No ceiling', status: 'APPROVED', amount: -5000 }, basis = basisOf([], [out]);
  assert.equal(basis.contract, 15000); assert.equal(basis.rows[2].note, 'Variation 1, work taken out');
  const half = workOutClaim(basis, { 'work:Foundations': 100 }); assert.equal(half.claim, 7500, 'taken off in step with the work');
  const cert = { id: 'k', status: 'CERTIFIED', certificateNo: 1, items: half.lines };
  assert.equal(workOutClaim(basisOf([cert], [out]), {}).claim, 0, 'an untouched claim is zero');
  const last = workOutClaim(basisOf([cert], [out]), { 'work:Roof': 100 }); assert.equal(last.done, 15000); assert.equal(last.claim, 7500);
  assert.equal(workOutClaim(basis, { 'work:Foundations': 100, 'var:v': 0 }).claim, 10000, 'the person can choose otherwise');
  const line = { description: 'Ceiling', qty: 2, unitPrice: -2500, total: -5000 };
  assert.ok(validateFields(RESOURCE_MAP.changeOrders, { name: 'x', projectId: 'p', items: [{ ...line, source: 'omit' }], amount: -5000 }).ok);
  assert.ok(!validateFields(RESOURCE_MAP.changeOrders, { name: 'x', projectId: 'p', items: [line] }).ok, 'other lines still cannot be below zero');
  assert.equal(countedBudgets([{ changeOrderId: 'v', originalBudget: -4000 }], [out]).length, 1); assert.equal(pctOf(-2500, -5000), 50);
}

// 5. Extra time
{
  const job = { endDate: '2027-03-31' }, first = extraTimeChange(job, 'v1', 'SUBMITTED', 'APPROVED', 14)!;
  assert.equal(first.endDate, '2027-04-14'); const now = { ...job, ...first };
  assert.equal(extraDays(now), 14);
  assert.equal(extraTimeChange(now, 'v1', 'SUBMITTED', 'APPROVED', 14), null, 'never added twice');
  assert.equal(extraTimeChange(now, 'v1', 'APPROVED', 'INCLUDED_IN_CERT', 14), null);
  const second = extraTimeChange(now, 'v2', 'UNDER_REVIEW', 'APPROVED', '7')!; assert.equal(second.endDate, '2027-04-21');
  const back = extraTimeChange({ ...now, ...second }, 'v1', 'APPROVED', 'DRAFT', 14)!; assert.equal(back.endDate, '2027-04-07'); assert.equal(extraDays({ ...now, ...back }), 7);
  assert.equal(extraTimeChange(job, 'old', 'APPROVED', 'INCLUDED_IN_CERT', 10), null, 'older approvals are left alone');
  assert.equal(extraTimeChange(job, 'old', 'APPROVED', 'DRAFT', 10), null);
  assert.equal(extraTimeChange({}, 'v', 'SUBMITTED', 'APPROVED', 5), null, 'no date to move');
}
console.log('african-procedures-qa: all passed');
