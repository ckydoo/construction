/* The ten smaller problems from the 26 December 2026 full test: pure rules, then
 * the database rules on a disposable PostgreSQL built from every migration. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { canRead, canWrite, ROLE_RULES, seesProfit } from '../src/lib/catalog';
import { withNetPay } from '../src/lib/financial';
import { retentionState } from '../src/lib/job-finance';
import { impossibleEntries } from '../src/lib/record-invariants';
import { refusalReason } from '../src/lib/save-refusal';
import { userMessage } from '../src/lib/user-message';
import { validateWorkflowTransition } from '../src/lib/workflow';
import { RESOURCES } from '../src/lib/resources';

const keys = (r: string, row: any, prior?: any) => Object.keys(impossibleEntries(r, row, prior));
function rules() {
  assert.equal(canRead('HR_MANAGER', 'payRuns') && canWrite('HR_MANAGER', 'payRuns'), true);
  for (const r of ['accounts', 'journals', 'arInvoices', 'apBills', 'payments', 'paymentApps', 'budgets', 'expenses']) assert.equal(canRead('HR_MANAGER', r) || canWrite('HR_MANAGER', r), false, r);
  assert.deepEqual(Object.keys(ROLE_RULES).filter(r => !seesProfit(r)).sort(), ['CLIENT_EXTERNAL', 'ESTIMATOR', 'HR_MANAGER', 'PLANT_MANAGER', 'PROCUREMENT', 'PROJECT_MANAGER', 'SAFETY_OFFICER', 'SITE_ENGINEER', 'SUBCONTRACTOR_EXTERNAL']);

  const back = { startDate: '2026-05-10', endDate: '2026-05-01' };
  assert.deepEqual(keys('projects', back), ['endDate']); assert.deepEqual(keys('leaveRequests', back), ['endDate']);
  assert.deepEqual(keys('projects', { startDate: '2026-05-10' }), []); assert.deepEqual(keys('leaveRequests', { startDate: '2026-05-10', endDate: '2026-05-10' }), []);
  assert.deepEqual(keys('projects', { ...back, name: 'New name' }, back), [], 'an old mistake does not block other edits');
  assert.deepEqual(keys('projects', { ...back, endDate: '2026-05-02' }, back), ['endDate']);
  const week = { weekStart: '2026-05-04', weekEnd: '2026-05-10' };
  assert.deepEqual(keys('timesheets', { ...week, regularHours: 900 }), ['regularHours']); assert.deepEqual(keys('timesheets', { ...week, regularHours: 45, overtimeHours: 10 }), []);
  assert.deepEqual(keys('timesheets', { regularHours: 169 }), ['regularHours']); assert.deepEqual(keys('timesheets', { weekStart: '2026-05-01', weekEnd: '2026-05-31', regularHours: 190 }), [], 'a monthly sheet');
  assert.deepEqual(keys('expenses', { amount: -5 }), ['amount']); assert.deepEqual(keys('expenses', { amount: 0 }), []); assert.deepEqual(keys('expenses', { amount: -5, name: 'x' }, { amount: -5 }), []);

  const net = (row: any, changed?: any) => (withNetPay as any)('payRuns', row, changed).netPay;
  assert.equal(net({ grossPay: 1000, deductions: 210.55 }), 789.45); assert.equal(net({ grossPay: 1000 }), 1000);
  assert.equal(net({ grossPay: 1000, deductions: 200, netPay: 850 }), 850, 'typed by hand');
  assert.equal(net({ grossPay: 1200, deductions: 200, netPay: 800 }, { grossPay: 1200 }), 1000); assert.equal(net({ grossPay: 1000, deductions: 200, netPay: 850 }, { status: 'PAID' }), 850);
  assert.equal(net({ deductions: 200 }), undefined);

  // Every reason must survive the check that hides technical wording from people.
  for (const raw of ['Invoice with allocation history cannot be changed or deleted through generic editing', 'Receipt has allocation history', 'Invoice has unreconciled historical paid status', 'Submit the record before approval', 'Return the approved record to draft before changing it']) {
    const said = refusalReason(raw); assert.notEqual(said, raw); assert.equal(userMessage({ message: said, status: 400 }), said, said);
  }
  for (const [r, from, to] of [['arInvoices', 'PAID', 'DRAFT'], ['arInvoices', 'PAID', 'VOID'], ['changeOrders', 'DRAFT', 'APPROVED'], ['changeOrders', 'SUBMITTED', 'INCLUDED_IN_CERT']]) {
    const x: any = validateWorkflowTransition(r, from, to, 'OWNER'); assert.equal(x.ok, false); assert.equal(userMessage({ message: x.error, status: x.status }), x.error, x.error);
  }

  const claim = { id: 'c', kind: 'CLAIM', status: 'ISSUED', items: [{ description: 'Work', qty: 1, unitPrice: 1000, total: 1000, source: 'work' }, { description: 'Retention', qty: 1, unitPrice: -100, total: -100, source: 'retention' }] };
  const state = (status?: string) => retentionState({ status: 'COMPLETED', closedOn: '2026-05-01' }, [], [claim, ...(status ? [{ kind: 'RETENTION', status, amount: 50 }] : [])], [], '2026-06-01');
  const pick = (s?: string) => { const { held, released, drafted, left, due } = state(s); return [held, released, drafted, left, due]; };
  assert.deepEqual(pick(), [100, 0, 0, 100, 50]); assert.deepEqual(pick('DRAFT'), [100, 0, 50, 100, 0]);
  assert.deepEqual(pick('ISSUED'), [100, 50, 0, 50, 0]); assert.deepEqual(pick('VOID'), [100, 0, 0, 100, 50]);
}

const OWNER = '11111111-1111-4111-8111-111111111111', ORG = '33333333-3333-4333-8333-333333333333';
async function database() {
  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp, citext, pg_trgm } });
  try {
    await db.exec(readFileSync('scripts/fixtures/supabase-stub.sql', 'utf8'));
    for (const f of readdirSync('supabase/migrations').sort()) await db.exec(`set search_path = public, extensions; ${readFileSync(`supabase/migrations/${f}`, 'utf8')}`);
    for (const role of Object.keys(ROLE_RULES)) for (const [fn, can] of [['app_read_resources', canRead], ['app_write_resources', canWrite]] as const) {
      const got = (await db.query<any>(`select public.${fn}($1) a`, [role])).rows[0].a;
      assert.deepEqual([...got].sort(), RESOURCES.filter(r => can(role, r.id)).map(r => r.id).sort(), `${fn} ${role}`);
    }
    await db.exec(`insert into auth.users(id,email) values ('${OWNER}','o@example.invalid');
      insert into public.organizations(id,name,slug,config) values ('${ORG}','QA','qa','{"modules":["projects","finance","procurement","vendors"],"resources":["projects","vendors","requisitions","purchaseOrders"]}');
      insert into public.memberships(user_id,organization_id,role) values ('${OWNER}','${ORG}','OWNER') on conflict do nothing;
      select set_config('request.jwt.claim.sub','${OWNER}',false); set role authenticated;`);
    let n = 0;
    const add = (id: string, resource: string, status: string, data: any = {}) => db.query('insert into public.records(id,organization_id,resource,number,title,status,data,created_by_id) values($1,$2,$3,$4,$5,$6,$7,auth.uid())', [id, ORG, resource, `${resource}-${++n}`, id, status, JSON.stringify({ ...data, status })]);
    const set = (id: string, status: string, patch: any = {}) => db.query('update public.records set status=$2, data=data||$3::jsonb where id=$1', [id, status, JSON.stringify({ ...patch, status })]);
    const is = async (id: string, want: string, why: string) => { const r = (await db.query<any>("select status, data->>'status' d from public.records where id=$1", [id])).rows[0]; assert.deepEqual([r.status, r.d], [want, want], why); };
    await add('r1', 'requisitions', 'APPROVED'); await add('r2', 'requisitions', 'APPROVED'); await add('r3', 'requisitions', 'SUBMITTED'); await add('r4', 'requisitions', 'ORDERED');
    await add('o1', 'purchaseOrders', 'DRAFT', { requisitionId: 'r1' }); await is('r1', 'APPROVED', 'a draft order is not placed');
    await set('o1', 'PENDING_APPROVAL'); await is('r1', 'APPROVED', 'waiting for approval');
    await set('o1', 'APPROVED'); await is('r1', 'ORDERED', 'order approved'); await set('o1', 'RECEIVED'); await is('r1', 'ORDERED', 'delivered');
    await set('o1', 'CANCELLED'); await is('r1', 'APPROVED', 'cancelled');
    await set('o1', 'APPROVED'); await add('o2', 'purchaseOrders', 'APPROVED', { requisitionId: 'r1' }); await set('o1', 'CANCELLED'); await is('r1', 'ORDERED', 'another order still covers it');
    await set('o2', 'APPROVED', { requisitionId: 'r2' }); await is('r1', 'APPROVED', 'order moved away'); await is('r2', 'ORDERED', 'order moved here');
    await db.query("update public.records set deleted_at=now() where id='o2'"); await is('r2', 'APPROVED', 'order deleted');
    await db.query("update public.records set deleted_at=null where id='o2'"); await is('r2', 'ORDERED', 'order restored');
    await add('o3', 'purchaseOrders', 'APPROVED', { requisitionId: 'r3' }); await is('r3', 'SUBMITTED', 'approval is not skipped'); await set('r3', 'APPROVED'); await is('r3', 'ORDERED', 'approved after ordering');
    await add('o4', 'purchaseOrders', 'DRAFT', { requisitionId: 'r4' }); await set('o4', 'CANCELLED'); await is('r4', 'ORDERED', 'marked by hand');
  } finally { await db.close(); }
}
(async () => { rules(); await database(); console.log('fix-next-qa: PASS'); })().catch(e => { console.error(e); process.exit(1); });
