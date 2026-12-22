/* Pure checks for the rules behind client logins, order values, approvals,
 * deletes and unsaved forms. No network. Run: npx tsx scripts/serious-fixes-qa.ts */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RESOURCES, RESOURCE_MAP } from '../src/lib/resources';
import { CLIENT_PORTAL_READ } from '../src/lib/catalog';
import { portalDef, portalRow, portalRowVisible } from '../src/lib/portal';
import { rowAllowed, type Scope } from '../src/lib/access';
import { financialTotalsPatch, normaliseLines, withOrderValue } from '../src/lib/financial';
import { validateWorkflowCreate, validateWorkflowTransition, WORKFLOW_RULES } from '../src/lib/workflow';
import { referenceKeys, usageMessage } from '../src/lib/record-usage';
import { userMessage } from '../src/lib/user-message';

// Client logins
const client: Scope = { kind: 'client', entityId: 'c1', projectIds: ['p1'], clientIds: ['c1'], departments: [] };
const onJob = (o: object) => ({ id: 'x', projectId: 'p1', clientId: 'c1', ...o });
assert.ok(!CLIENT_PORTAL_READ.includes('budgets'));
assert.equal(rowAllowed(client, 'arInvoices', onJob({ status: 'DRAFT' })), false);
assert.equal(rowAllowed(client, 'arInvoices', onJob({ status: 'ISSUED' })), true);
assert.equal(rowAllowed(client, 'documents', onJob({ status: 'DRAFT' })), false);
assert.equal(rowAllowed(client, 'payments', onJob({ direction: 'PAYMENT', status: 'CLEARED' })), false);
assert.equal(rowAllowed(client, 'payments', onJob({ direction: 'RECEIPT', status: 'CLEARED' })), true);
assert.equal(rowAllowed(client, 'contracts', onJob({ kind: 'Subcontract', status: 'ACTIVE' })), false);
assert.equal(rowAllowed(client, 'contracts', onJob({ kind: 'Prime contract', status: 'ACTIVE' })), true);
assert.equal(portalRowVisible('subcontractor', 'contracts', { projectId: 'p1', counterparty: 's2' }, 's1'), false);
assert.equal(portalRowVisible('subcontractor', 'contracts', { projectId: 'p1', counterparty: 's1' }, 's1'), true);
const job = { id: 'p1', name: 'Job', contractValue: 100, budget: 80, costToDate: 50, proposedEstimateCost: 70 };
assert.deepEqual(portalRow('client', 'projects', job), { id: 'p1', name: 'Job', contractValue: 100 });
assert.deepEqual(portalRow(null, 'projects', job), job);
const def = portalDef(RESOURCE_MAP.projects, 'CLIENT_EXTERNAL');
for (const k of ['budget', 'costToDate', 'proposedEstimateCost']) assert.ok(!def.fields.some(f => f.key === k) && !def.columns.includes(k), k);
assert.equal(portalDef(RESOURCE_MAP.projects, 'OWNER'), RESOURCE_MAP.projects);
const staff: Scope = { kind: 'staff', entityId: 'e1', projectIds: ['p1'], clientIds: [], departments: [] };
assert.equal(rowAllowed(staff, 'arInvoices', onJob({ status: 'DRAFT' })), true, 'the team still sees drafts');
const sql = readFileSync('supabase/migrations/20261223000000_portal_private_rows.sql', 'utf8');
for (const s of ["p_resource = 'budgets'", "= 'DRAFT'", "'SUPPLY AGREEMENT'"]) assert.ok(sql.includes(s), s);

// The database removes the same figures the app does, for the same logins
const costSql = readFileSync('supabase/migrations/20261224000000_portal_job_costs.sql', 'utf8');
for (const role of ['CLIENT_EXTERNAL', 'SUBCONTRACTOR_EXTERNAL']) {
  const inDb = costSql.match(new RegExp(`when '${role}' then array\\[([^\\]]+)\\]`))![1].replace(/'/g, '').split(',').sort();
  const shown = portalDef(RESOURCE_MAP.projects, role).fields.map(f => f.key);
  assert.deepEqual(RESOURCE_MAP.projects.fields.map(f => f.key).filter(k => !shown.includes(k)).sort(), inDb, role);
}

// Order value
const items = [{ description: 'Cement', qty: 10, unitPrice: 12.5 }];
assert.equal(financialTotalsPatch('purchaseOrders', { vatPct: 0 }, normaliseLines(items)).amount, 125);
assert.equal(financialTotalsPatch('purchaseOrders', { vatPct: 15 }, normaliseLines(items)).amount, 143.75);
assert.deepEqual(financialTotalsPatch('purchaseOrders', { amount: 900 }, normaliseLines([{ description: 'Cement', qty: 10, unitPrice: 0 }])), {}, 'lines without prices keep the typed value');
assert.equal(withOrderValue('purchaseOrders', { amount: null, items }).amount, 125);
assert.equal(withOrderValue('purchaseOrders', { amount: 99, items }).amount, 99);

// Approvals
for (const s of ['APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED']) {
  assert.equal(validateWorkflowCreate('purchaseOrders', s, 'SITE_ENGINEER').ok, false, s);
  assert.equal(validateWorkflowTransition('purchaseOrders', 'DRAFT', s, 'SITE_ENGINEER').ok, false, s);
}
for (const s of ['', 'DRAFT', 'PENDING_APPROVAL', 'CANCELLED']) assert.equal(validateWorkflowCreate('purchaseOrders', s, 'SITE_ENGINEER').ok, true, s);
assert.equal(validateWorkflowCreate('purchaseOrders', 'APPROVED', 'PROCUREMENT').ok, true);
assert.equal(validateWorkflowTransition('purchaseOrders', 'APPROVED', 'RECEIVED', 'SITE_ENGINEER').ok, true, 'receiving an approved order is site work');
assert.equal(validateWorkflowCreate('expenses', 'REIMBURSED', 'SITE_ENGINEER').ok, false);
assert.equal(validateWorkflowCreate('leaveRequests', 'APPROVED', 'SITE_ENGINEER').ok, false);
assert.equal(validateWorkflowCreate('clients', 'ACTIVE', 'SITE_ENGINEER').ok, true);
for (const r of WORKFLOW_RULES) assert.equal(validateWorkflowCreate(r.resource, RESOURCE_MAP[r.resource].statusOptions![0], 'SITE_ENGINEER').ok, true, `${r.resource} can still be started by anyone`);

// Deletes: every message must reach the person, not be replaced by a generic one
assert.ok(referenceKeys('clients').includes('clientId') && referenceKeys('projects').includes('projectId'));
for (const r of RESOURCES) for (const name of ['This record', 'Nothing was deleted. CLI-0004']) {
  const text = usageMessage(name, [{ label: r.label, count: 12 }, { label: 'Payment certificates', count: 3 }, { label: 'Variations & extras', count: 2 }, { label: 'Leads', count: 1 }]);
  assert.equal(userMessage({ message: text, status: 409 }, 'fallback'), text, text);
}
console.log('serious-fixes-qa: all checks passed');
