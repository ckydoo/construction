import assert from 'node:assert/strict';
import { RESOURCES, RESOURCE_MAP } from '../src/lib/resources';
import { visibleColumns, visibleFields } from '../src/lib/module-visibility';
import { portalDef } from '../src/lib/portal';
import { columnChoices, listColumns, listView, listViews, rowInView, shownStatus, summariseRows, viewFilter } from '../src/lib/list-views';
import { budgetRows, jobAttention, jobHealth, orderedNotBilled, owedByClient, recordSummaries } from '../src/lib/job-overview';
import { defaultCurrencyConfig } from '../src/lib/currency';

const today = '2026-12-23', cfg = defaultCurrencyConfig('USD');
const all = { modules: [...new Set(RESOURCES.map(r => r.module))], resources: RESOURCES.map(r => r.id), tax: { enabled: false } };

// Lists: about six columns, only real and visible fields, and nothing a portal login may not see.
for (const def of RESOURCES) {
  const fields = visibleFields(def, all), cols = listColumns(def, fields, visibleColumns(def, all));
  assert.ok(cols.length >= 1 && cols.length <= 6, `${def.id}: ${cols.length}`);
  for (const c of cols) for (const k of [c.key, c.second]) if (k && k !== 'outstanding') assert.ok(def.fields.some(f => f.key === k), `${def.id}.${k}`);
  for (const view of listViews(def.id)) for (const cond of view.any) for (const st of cond.statuses) assert.ok(def.statusOptions?.includes(st), `${def.id} ${view.id} ${st}`);
}
const sub = portalDef(RESOURCE_MAP.projects, 'SUBCONTRACTOR_EXTERNAL')!, subFields = visibleFields(sub, all);
assert.ok(!listColumns(sub, subFields, visibleColumns(sub, all)).some(c => c.key === 'contractValue'));
assert.ok(!columnChoices(sub, subFields).some(f => ['budget', 'costToDate', 'proposedEstimateCost', 'contractValue'].includes(f.key)));
const noClients = { ...all, resources: all.resources.filter(r => r !== 'clients') };
assert.deepEqual(listColumns(RESOURCE_MAP.arInvoices, visibleFields(RESOURCE_MAP.arInvoices, noClients), [])[0], { key: 'projectId' });
assert.ok(!listColumns(RESOURCE_MAP.arInvoices, visibleFields(RESOURCE_MAP.arInvoices, all), [], { hideJob: true })[0].second);

// Quick filters: every unpaid invoice is in exactly one of awaiting, overdue and paid.
const inv = (id: string, status: string, dueDate: any, total: number, amountPaid = 0, more = {}) => ({ id, status, dueDate, total, amountPaid, currency: 'USD', ...more });
const invoices = [inv('a', 'ISSUED', '2026-12-23', 100), inv('b', 'ISSUED', '2026-12-12', 200, 50), inv('c', 'PARTIALLY_PAID', '2026-12-01', 300, 100), inv('d', 'PAID', '2026-11-01', 400, 400), inv('e', 'DRAFT', '2026-01-01', 500), inv('f', 'VOID', '2026-01-01', 900), inv('g', 'ISSUED', '', 10), inv('h', 'OVERDUE', '2027-02-01', 20), inv('i', 'ISSUED', null, 5, 0, { currency: 'ZAR' })];
const views = listViews('arInvoices');
for (const i of invoices) assert.equal(views.filter(v => rowInView('arInvoices', i, v, today)).length, ['DRAFT', 'VOID'].includes(i.status) ? 0 : 1, i.id);
const sum = summariseRows('arInvoices', invoices, today);
assert.deepEqual([sum.all, sum.counts], [9, { awaiting: 3, overdue: 3, paid: 1 }]);
assert.deepEqual(sum.totals.all, { USD: { total: 1530, outstanding: 480 }, ZAR: { total: 5, outstanding: 5 } }, 'cancelled invoices are not in the totals and drafts are not owed');
assert.equal(shownStatus('arInvoices', invoices[1], today), 'OVERDUE');
assert.equal(shownStatus('arInvoices', invoices[0], today), 'ISSUED', 'due today is not late');
assert.equal(viewFilter('arInvoices', listView('arInvoices', 'overdue')!, today), 'status.in.(OVERDUE),and(status.in.(ISSUED,PARTIALLY_PAID),data->>dueDate.gte.1900,data->>dueDate.lt.2026-12-23)');
assert.equal(listView('arInvoices', 'anything'), undefined);

// Job page: a plain sentence, and what is waiting for this person only.
assert.equal(jobHealth(65, 36_000, 48_000).text, 'Cost is ahead of progress: 75% of the budget is used and 65% of the work is done.');
assert.equal(jobHealth(72, 36_000, 48_000).tone, 'ok');
assert.equal(jobHealth(90, 50_000, 48_000).tone, 'over');
assert.equal(jobHealth(65, undefined, 48_000).used, null, 'an outside login gets no cost figure');
assert.equal(jobHealth(0, 0, 0).text, 'No progress recorded yet.');
assert.deepEqual(owedByClient(invoices.filter(i => i.currency === 'USD'), cfg, 'USD', today), { outstanding: 480, daysOverdue: 22 });
const orders = [{ id: 'p1', status: 'APPROVED', amount: 1000 }, { id: 'p2', status: 'PENDING_APPROVAL', amount: 1480, number: 'PO-021', name: 'Cement' }];
assert.equal(orderedNotBilled(orders, [{ purchaseOrderId: 'p1', status: 'ISSUED', total: 400 }, { purchaseOrderId: 'p1', status: 'DRAFT', total: 100 }], cfg, 'USD'), 600);
const grouped = { arInvoices: invoices, purchaseOrders: orders, tasks: [{ id: 't', name: 'Roof trusses', status: 'NOT_STARTED', plannedEnd: '2026-12-25' }, { id: 'u', name: 'Later', status: 'NOT_STARTED', plannedEnd: '2027-03-01' }] };
const see = (role: string) => jobAttention({ grouped, role, currency: 'USD', today, format: n => `$${n}`, day: String }).map(a => a.title);
assert.ok(see('OWNER').includes('Approve order: Cement, $1480') && see('OWNER').includes('Roof trusses is due 2026-12-25'));
assert.ok(!see('SITE_ENGINEER').some(t => /Approve order|payment reminder/.test(t)));
for (const role of ['CLIENT_EXTERNAL', 'SUBCONTRACTOR_EXTERNAL']) assert.deepEqual(see(role), []);
const rec = recordSummaries(grouped as any, cfg, 'USD', today);
assert.equal(rec.purchaseOrders.note, '1 to approve');
assert.ok(rec.arInvoices.urgent && rec.arInvoices.note === '3 overdue');
assert.deepEqual(budgetRows([{ id: 'x', name: 'Labour', status: 'APPROVED', originalBudget: 10, approvedVariations: 5, actualToDate: 4 }, { id: 'y', status: 'DRAFT', originalBudget: 9 }], cfg, 'USD', true), [{ key: 'x', name: 'Labour', budget: 15, cost: 4 }]);
console.log('PASS: list columns, quick filters, totals, job health, attention per role and record summaries.');
