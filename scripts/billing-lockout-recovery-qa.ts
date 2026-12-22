/* A customer who misses the grace period, or abandons a checkout, must still be
 * able to pay. Runs the production sweep, lifecycle, pay route and Paynow
 * webhook code against an in-memory database and a signed fake Paynow. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const nodeRequire = createRequire(path.resolve('scripts/billing-lockout-recovery-qa.ts'));
const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const tables: Record<string, any[]> = {};
let paynowPaid = false, paynowStatus = 'Created', clock = 0;

function from(table: string) {
  const rows = (tables[table] ||= []);
  const filters: ((r: any) => boolean)[] = [];
  let op = 'select', value: any, one = false, conflict = 'id';
  const run = () => {
    let hit = rows.filter(r => filters.every(f => f(r)));
    if (op === 'update') hit.forEach(r => Object.assign(r, value, { updated_at: `t${++clock}` }));
    if (op === 'insert' || op === 'upsert') {
      const keys = conflict.split(',');
      const old = op === 'upsert' && rows.find(r => keys.every(k => r[k] === value[k]));
      if (old) { Object.assign(old, value); hit = [old]; }
      else { const row = { id: `${table}-${rows.length + 1}`, ...value }; rows.push(row); hit = [row]; }
    }
    const copy = structuredClone(hit);
    return { data: one ? copy[0] || null : copy, error: null };
  };
  const q: any = {
    select: () => q, order: () => q, limit: () => q,
    eq: (k: string, v: any) => { filters.push(r => r[k] === v); return q; },
    neq: (k: string, v: any) => { filters.push(r => r[k] !== v); return q; },
    in: (k: string, v: any[]) => { filters.push(r => v.includes(r[k])); return q; },
    lte: (k: string, v: any) => { filters.push(r => r[k] <= v); return q; },
    update: (v: any) => { op = 'update'; value = v; return q; },
    insert: (v: any) => { op = 'insert'; value = v; return q; },
    upsert: (v: any, o: any) => { op = 'upsert'; value = v; conflict = o.onConflict; return q; },
    single: () => { one = true; return q; }, maybeSingle: () => { one = true; return q; },
    then: (ok: any, bad: any) => Promise.resolve().then(run).then(ok, bad),
  };
  return q;
}

const env: any = { BILLING_ENABLED: 'true', PAYNOW_INTEGRATION_ID: '1', PAYNOW_INTEGRATION_KEY: 'key' };
const stubs: Record<string, any> = {
  supabase: { supabaseAdmin: () => ({ from }) }, email: { appBaseUrl: () => 'https://app.test' },
  'notification-service': { adminUserIds: async () => [], notifyUsersByCategory: async () => {}, orgSlug: async () => 'slug', queueCategoryEmails: async () => {} },
  auth: { apiAuth: async () => ({ orgId: 'org', orgSlug: 'slug', role: 'OWNER', email: 'a@example.test' }) },
  'next/server': { NextResponse: { json: (body: any, o: any) => ({ body, status: o?.status || 200 }) } },
};
const cache: Record<string, any> = {};
function load(file: string): any {
  if (cache[file]) return cache[file];
  const exports = (cache[file] = {} as any);
  const code = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(code, {
    exports, module: { exports }, console, Date, URL, URLSearchParams, Buffer, structuredClone, AbortSignal,
    process: { env }, fetch: fakeFetch,
    require: (name: string) => {
      const base = name.split('/').pop()!;
      if (stubs[name]) return stubs[name];
      if (!name.startsWith('.') && !name.startsWith('@/')) return nodeRequire(name);
      if (stubs[base]) return stubs[base];
      const full = name.startsWith('@/') ? path.join('src', name.slice(2)) : path.join(path.dirname(file), name);
      return load(`${full}.ts`);
    },
  });
  return exports;
}
const paynow = load('src/lib/paynow-billing.ts');
const cron = load('src/lib/billing-cron.ts');
const pay = load('src/app/api/[org]/billing/pay/route.ts');

/** The daily sweeps from trial end until the invoice is written off. */
async function missGrace(daysLate: number) {
  seed(-daysLate);
  for (const day of [0, 1, 2, 3, 4, 5]) await cron.runBillingSweep(new Date(Date.now() - (daysLate - day - 0.1) * DAY));
}
const signed = (f: Record<string, string>) =>
  new URLSearchParams({ ...f, hash: paynow.paynowHash(Object.values(f), 'key') }).toString();
const POLL = 'https://www.paynow.co.zw/poll/1';
async function fakeFetch(url: string) {
  const text = url === POLL
    ? signed({ reference: 'REF', amount: '6.00', status: paynowPaid ? 'Paid' : paynowStatus })
    : (paynowStatus = 'Created', signed({ status: 'Ok', browserurl: 'https://www.paynow.co.zw/pay/1', pollurl: POLL }));
  return { ok: true, text: async () => text };
}
const request = (): any => ({ url: 'https://app.test/x', json: async () => ({ invoiceId: 'inv' }) });
const payNow = () => pay.POST(request(), { params: Promise.resolve({ org: 'slug' }) });
const webhook = (status: string) => {
  paynowStatus = status;
  return paynow.processPaynowWebhook(signed({ reference: 'REF', amount: '6.00', status, pollurl: POLL }), request());
};
const sub = () => tables.billing_subscriptions[0];
const invoice = () => tables.billing_invoices[0];

function seed(trialEnd: number, s: any = {}, i: any = {}) {
  for (const k of Object.keys(tables)) delete tables[k];
  paynowPaid = false;
  tables.billing_subscriptions = [{
    organization_id: 'org', plan_id: 'STARTER', status: 'trialing', gateway: 'paynow', paynow_preferred: true,
    trial_ends_at: at(trialEnd), current_period_end: null, metadata: {}, ...s,
  }];
  tables.billing_invoices = [{
    id: 'inv', updated_at: 't0', organization_id: 'org', reference: 'REF', invoice_number: 'REF', plan_id: 'STARTER', gateway: 'paynow',
    amount_usd: '6.00', currency: 'USD', status: 'pending', due_at: at(trialEnd),
    period_start: at(trialEnd), period_end: at(trialEnd + 30),
    metadata: { invoiceKind: 'subscription_prepay', prepayAfterTrial: true }, ...i,
  }];
}

async function main() {
  // Missed grace, then paid: both within the original month and long after it.
  for (const daysLate of [13, 70]) {
    await missGrace(daysLate);
    assert.equal(sub().status, 'locked');
    assert.equal(invoice().status, 'failed');
    const started = await payNow();
    assert.equal(started.status, 200, started.body.error);
    assert.equal(started.body.url, 'https://www.paynow.co.zw/pay/1');
    assert.equal(sub().status, 'locked', 'opening a checkout must not grant access');
    await cron.runBillingSweep();
    assert.equal(sub().status, 'locked', 'the sweep must not restart grace');
    assert.equal(invoice().status, 'pending');
    paynowPaid = true;
    assert.equal((await webhook('Paid')).ok, true);
    assert.equal(sub().status, 'active');
    assert.ok(new Date(sub().current_period_end).getTime() > Date.now() + 27 * DAY, 'a full month is granted');
    await cron.runBillingSweep();
    assert.equal(sub().status, 'active');
    assert.equal(tables.billing_invoices.length, 1);
    assert.equal((await payNow()).status, 409, 'a paid invoice cannot be paid again');
  }

  // Abandoning Paynow while locked keeps it locked and payable.
  await missGrace(13); await payNow(); await webhook('Cancelled');
  assert.equal(sub().status, 'locked');
  assert.equal((await payNow()).status, 200);

  // Abandoning Paynow during the trial keeps the trial, and the invoice.
  seed(5); await payNow(); await webhook('Cancelled');
  assert.equal(sub().status, 'trialing');
  assert.equal(invoice().status, 'pending');
  assert.equal(invoice().period_start, invoice().due_at, 'an early payment keeps its original month');
  assert.equal((await payNow()).status, 200);

  // The same holds for an early renewal inside a paid month.
  seed(-25, { status: 'active', current_period_end: at(5) },
    { period_start: at(5), period_end: at(35), due_at: at(5), metadata: { invoiceKind: 'subscription_renewal' } });
  await webhook('Cancelled');
  assert.equal(sub().status, 'active');

  // During grace a cancelled attempt is still recorded, and can be retried.
  seed(-1, { status: 'grace', grace_until: at(2) }); await webhook('Cancelled');
  assert.equal(sub().status, 'past_due');
  assert.equal(invoice().status, 'failed');
  assert.equal((await payNow()).status, 200);

  // A complimentary workspace is not asked to pay, and a late cancellation from
  // a checkout opened earlier does not take its access away.
  seed(-13, { status: 'comped' }, { status: 'failed' });
  assert.equal((await payNow()).status, 409);
  assert.equal(invoice().status, 'failed');
  seed(-13, { status: 'comped' }); await webhook('Cancelled');
  assert.equal(sub().status, 'comped');

  // A failed invoice is not payable once another invoice covers the period.
  seed(-13, { status: 'active', current_period_end: at(17) }, { status: 'failed' });
  tables.billing_invoices.push({ ...invoice(), id: 'other', reference: 'OTHER', status: 'paid' });
  assert.equal((await payNow()).status, 409);
  console.log('Billing lockout recovery checks passed');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
