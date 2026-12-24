/* The money on one job, from contract to last payment. Pure rules, no server. */
import assert from 'node:assert/strict';
import { jobFinance, workOutClaim, rowKey, lineKey, costBySection, NO_SECTION } from '../src/lib/job-finance';
import { computeJobProfitability } from '../src/lib/profitability';
import { validateFields } from '../src/lib/field-validation';
import { RESOURCE_MAP } from '../src/lib/resources';
import { financialTotalsPatch, normaliseLines } from '../src/lib/financial';
import { documentRows } from '../src/lib/quote-pricing';
import { retentionNotice } from '../src/lib/retention-reminders';
import { CONVERSION_RULES } from '../src/lib/conversions';

const cfg: any = { base: 'USD', rates: { USD: 1 } }, today = '2026-12-24';
const line = (section: string, total: number, d = section) => ({ description: d, detail: '', qty: 1, unitPrice: total, total, section });
const project: any = { id: 'p', name: 'Moyo house', contractValue: 58000, currency: 'USD', status: 'ACTIVE' };
const prices: [string, number][] = [['Site set-up', 3000], ['Foundations', 11000], ['Walls', 14000], ['Roof', 12000], ['Finishes', 13000], ['Plumbing and electrical', 5000]];
const contract: any = { id: 'c', kind: 'Prime contract', status: 'ACTIVE', value: 58000, retentionPct: 5, items: prices.map(([s, v]) => line(s, v)) };
const veranda: any = { id: 'v1', number: 'CO-1', name: 'Veranda', amount: 4000, status: 'APPROVED' };
const deposit: any = { id: 'd', kind: 'DEPOSIT', amount: 5800, total: 5800, status: 'PAID', vatPct: 0, items: [] };
const run = (grouped: any, more: any = {}) => jobFinance({ project, grouped, cfg, today, showCost: true, taxRate: 0, ...more });
const asInvoice = (id: string, r: any, claimNo: number, more: any = {}) => ({ id, kind: 'CLAIM', claimNo, status: 'ISSUED', amount: r.net, total: r.total, vatPct: 0, items: r.lines, ...more });

// Claims follow the drawn example: 28,600 claimed, then 39,200 done.
const g: any = { contracts: [contract], changeOrders: [veranda], arInvoices: [deposit], paymentApps: [] };
let f = run(g);
assert.equal(f.claim.contract, 62000); assert.equal(f.claim.number, 1); assert.equal(f.claim.depositPct, 10);
const c1 = workOutClaim(f.claim, { 'work:Site set-up': 100, 'work:Foundations': 100, 'work:Walls': 80, 'work:Roof': 20, 'work:Plumbing and electrical': 20 });
assert.equal(c1.claim, 28600); assert.equal(c1.retention, 1430); assert.equal(c1.deposit, 2860); assert.equal(c1.total, 24310);
assert.equal(c1.lines.reduce((t, l) => t + l.total, 0), c1.net);
g.arInvoices = [deposit, asInvoice('i1', c1, 1)];
f = run(g);
assert.equal(f.claimed, 28600); assert.equal(f.claim.number, 2); assert.equal(f.retention.held, 1430);
const c2 = workOutClaim(f.claim, { 'work:Walls': 100, 'work:Roof': 60, 'work:Plumbing and electrical': 40, 'var:v1': 50 });
assert.deepEqual([c2.done, c2.previous, c2.claim, c2.retention, c2.deposit, c2.net], [39200, 28600, 10600, 530, 1060, 9010]);
assert.equal(workOutClaim(f.claim, {}).claim, 0, 'nothing entered claims nothing');

// The last claim gives back whatever is left of the deposit, and everything adds up to the contract.
g.arInvoices.push(asInvoice('i2', c2, 2));
f = run(g);
const all = Object.fromEntries(f.claim.rows.map(r => [rowKey(r), 100]));
const c3 = workOutClaim(f.claim, all);
assert.equal(c3.done, 62000); assert.equal(c3.deposit, 1880);
assert.equal(Math.round((5800 + c1.net + c2.net + c3.net + c1.retention + c2.retention + c3.retention) * 100) / 100, 62000, 'invoices plus retention equal the contract');

// A void claim gives its work back. A draft still counts.
assert.equal(run({ ...g, arInvoices: [deposit, asInvoice('i1', c1, 1, { status: 'VOID' })] }).claimed, 0);
assert.equal(run({ ...g, arInvoices: [deposit, asInvoice('i1', c1, 1, { status: 'DRAFT' })] }).claimed, 28600);
// A certificate and the invoice made from it are one claim.
const cert: any = { id: 'k', certificateNo: 1, status: 'CERTIFIED', netCertified: c1.net, currency: 'ZWG', items: c1.lines, projectId: 'p' };
const made: any = CONVERSION_RULES.find(r => r.id === 'certificate-to-invoice')!.build(cert, { today, addDays: () => today, taxRate: 0 } as any);
assert.equal(made.kind, 'CLAIM'); assert.equal(made.currency, 'ZWG'); assert.equal(made.items.length, c1.lines.length);
f = run({ ...g, arInvoices: [deposit, { ...made, currency: 'USD', id: 'ki', status: 'ISSUED', amount: c1.net, sourceResource: 'paymentApps', sourceId: 'k' }], paymentApps: [cert] });
assert.equal(f.claimed, 28600); assert.equal(f.retention.held, 1430); assert.equal(f.claim.earlierLeft, 0); assert.equal(f.claims.length, 2, 'the certificate is not listed twice');
// Stage invoices from before claims existed are given back, never charged twice.
f = run({ ...g, arInvoices: [{ id: 'old', amount: 10000, total: 10000, status: 'PAID' }] });
assert.equal(f.claim.earlierLeft, 10000);
const c4 = workOutClaim(f.claim, { 'work:Foundations': 100, 'work:Site set-up': 100 });
assert.equal(c4.earlier, 10000); assert.equal(c4.net, 14000 - 700 - 10000);
// An invoice in another currency is reported, not netted off.
assert.equal(run({ ...g, arInvoices: [{ id: 'z', amount: 900, currency: 'ZWG', status: 'ISSUED' }] }).claim.otherCurrency, true);

// Line by line, then by section again.
const two: any = { ...contract, items: [line('Walls', 10000, 'Bricks'), line('Walls', 4000, 'Lintels'), line('Rest', 44000)] };
f = run({ contracts: [two], arInvoices: [] });
const l1 = workOutClaim(f.claim, { [lineKey(0)]: 50 });
assert.equal(l1.claim, 5000); assert.equal(l1.lines[0].source, 'work:0');
f = run({ contracts: [two], arInvoices: [asInvoice('x', l1, 1)] });
assert.equal(f.claim.rows[0].previous, 5000); assert.equal(f.claim.rows[0].lines[0].previous, 5000); assert.equal(f.claim.rows[0].lines[1].previous, 0);
assert.equal(workOutClaim(f.claim, { 'work:Walls': 100 }).claim, 9000);
// Awkward rounding still closes at the exact contract value.
const thirds: any = { ...contract, value: 100, items: [line('A', 33.33), line('A', 33.33), line('A', 33.33)] };
f = jobFinance({ project: { ...project, contractValue: 100 }, grouped: { contracts: [thirds], arInvoices: [] }, cfg, today, showCost: false, taxRate: 15 });
assert.equal(f.claim.contract, 100);
const r3 = workOutClaim(f.claim, { [lineKey(0)]: 100, [lineKey(1)]: 100, [lineKey(2)]: 100 }, { retentionPct: 0 });
assert.equal(r3.claim, 100); assert.equal(r3.total, 115);
// Lines that do not match the contract value are not used to claim.
assert.deepEqual(run({ contracts: [{ ...contract, items: [line('A', 5)] }] }).work.map(w => w.name), ['Contract works']);

// Saving keeps the deductions and adds them up; an ordinary line still cannot be negative.
const def = RESOURCE_MAP.arInvoices, saved = validateFields(def, { name: 'Claim 1', projectId: 'p', items: c1.lines });
assert.ok(saved.ok, JSON.stringify(saved.errors));
assert.equal(financialTotalsPatch('arInvoices', { vatPct: 0 }, normaliseLines(saved.clean.items)).total, c1.net);
assert.equal(normaliseLines(saved.clean.items).find(l => l.source === 'retention')!.total, -1430);
assert.ok(!validateFields(def, { name: 'x', projectId: 'p', items: [{ description: 'a', qty: 1, unitPrice: -5 }] }).ok);

// Retention: half when the job is complete, the rest after the defects period.
const inv = [asInvoice('i1', c1, 1)];
const ret = (p: any, extra: any[] = []) => jobFinance({ project: { ...project, ...p }, grouped: { contracts: [{ ...contract, defectsPeriod: 6 }], arInvoices: [...inv, ...extra] }, cfg, today, showCost: false, taxRate: 0 }).retention;
assert.equal(ret({}).due, 0); assert.equal(ret({ status: 'COMPLETED', actualCompletion: '2026-12-01' }).due, 715);
assert.equal(ret({ status: 'COMPLETED', actualCompletion: '2026-08-31' }).finalDate, '2027-02-28');
assert.equal(ret({ status: 'COMPLETED', actualCompletion: '2026-06-01' }).due, 1430);
assert.equal(ret({ status: 'COMPLETED', actualCompletion: '2026-06-01' }, [{ kind: 'RETENTION', amount: 715, status: 'ISSUED' }]).due, 715);

// Variations: the cost reaches the budget only once approved.
const budgets: any[] = [{ id: 'b', status: 'APPROVED', originalBudget: 46400, items: prices.map(([s, v]) => line(s, v * .8)) }, { id: 'bv', changeOrderId: 'v1', status: 'DRAFT', originalBudget: 3200, items: [] }];
const profit = (co: any) => computeJobProfitability({ org: 'o', project, cfg, budgets, changeOrders: [co] });
assert.equal(profit(veranda).budget, 49600); assert.equal(profit(veranda).forecastMargin, 12400);
assert.equal(profit({ ...veranda, status: 'SUBMITTED' }).budget, 46400);
assert.equal(computeJobProfitability({ org: 'o', project: { ...project, budget: 46400 }, cfg, budgets: [budgets[1]], changeOrders: [veranda] }).budget, 49600);

// Cost by section.
const cost = costBySection({ project, work: run(g).work, budgets, changeOrders: [veranda], currency: 'USD', cfg, workOrders: [{ id: 'w', status: 'COMPLETE', cost: 50 }],
  purchaseOrders: [{ id: 'o1', status: 'APPROVED', amount: 3000, section: 'Roof' }, { id: 'o2', status: 'DRAFT', amount: 999, section: 'Roof' }],
  apBills: [{ id: 'x', status: 'ISSUED', total: 600, purchaseOrderId: 'o1' }, { id: 'y', status: 'ISSUED', total: 9150, section: 'foundations' }],
  expenses: [{ id: 'e', status: 'APPROVED', amount: 1300, section: 'Veranda' }], timesheets: [{ id: 't', status: 'APPROVED', labourCost: 40 }] });
const at = (n: string) => cost.find(r => r.name === n)!;
assert.deepEqual([at('Roof').cost, at('Roof').onOrder, at('Roof').remaining], [600, 2400, 6600]);
assert.equal(at('Foundations').remaining, -350); assert.deepEqual([at('Veranda').budget, at('Veranda').cost], [3200, 1300]);
assert.equal(at(NO_SECTION).cost, 90);
const totalCost = cost.reduce((t, r) => t + r.cost, 0);
assert.equal(totalCost, 600 + 9150 + 1300 + 90, 'no cost is lost');

// An unsent deposit is not taken off, and the claim says so.
f = run({ contracts: [contract], changeOrders: [], arInvoices: [{ ...deposit, number: 'INV-1', status: 'DRAFT' }], paymentApps: [] });
assert.equal(workOutClaim(f.claim, { 'work:Walls': 50 }).deposit, 0); assert.deepEqual(f.claim.unsent, ['INV-1']);
// A claim prints as a flat list, without a heading over retention.
assert.deepEqual(documentRows(c1.lines).filter(r => r.kind === 'heading'), []);
// Retention notices: none while work goes on, half at completion, the rest after the defects period.
const kept = { contracts: [contract], arInvoices: [asInvoice('i1', c1, 1)], paymentApps: [] }, tell = (p: any) => retentionNotice('o', { ...project, ...p }, kept, today, (v, c) => `${c} ${v}`);
assert.equal(tell({}), null);
assert.match(tell({ status: 'COMPLETED', endDate: '2026-12-01' })!.body, /^USD 715 is due/);
assert.match(tell({ status: 'CLOSED', closedOn: '2026-05-01' })!.body, /^USD 1430 is due.*defects period/);
console.log('PASS job finance: claims, retention, variations and cost by section');
