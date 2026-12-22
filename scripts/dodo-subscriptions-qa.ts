/* Card subscriptions end to end: the production routes, webhook, sweep and
 * migrations, against an in-memory PostgreSQL built from every migration and a
 * fake Dodo that follows its documented behaviour. Contacts nothing real. */
import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';

const DAY = 86_400_000;
const nodeRequire = createRequire(path.resolve('scripts/dodo-subscriptions-qa.ts'));
const db = new PGlite({ extensions: { citext, pg_trgm, pgcrypto, uuid_ossp } });
const secretBytes = Buffer.from('test-only-webhook-secret');
const products: Record<string, number> = { pdt_starter: 600, pdt_pro: 1400, pdt_ent: 2600,
  pdt_starter_q: 1620, pdt_pro_q: 3780, pdt_ent_q: 7020, pdt_starter_y: 6000, pdt_pro_y: 14000, pdt_ent_y: 26000 };
const monthsOf = (id: string) => id.endsWith('_q') ? 3 : id.endsWith('_y') ? 12 : 1;
let lasts = 20;
const env: any = {
  BILLING_ENABLED: 'true', PAYNOW_INTEGRATION_ID: '1', PAYNOW_INTEGRATION_KEY: 'key', DODO_LIVE_BILLING_ENABLED: 'true',
  DODO_LIVE_API_KEY: 'dodo_live_fake', DODO_LIVE_WEBHOOK_SECRET: `whsec_${secretBytes.toString('base64')}`,
  DODO_LIVE_PRODUCT_STARTER: 'pdt_starter', DODO_LIVE_PRODUCT_PRO: 'pdt_pro', DODO_LIVE_PRODUCT_ENTERPRISE: 'pdt_ent',
  DODO_LIVE_PRODUCT_STARTER_QUARTERLY: 'pdt_starter_q', DODO_LIVE_PRODUCT_PRO_QUARTERLY: 'pdt_pro_q', DODO_LIVE_PRODUCT_ENTERPRISE_QUARTERLY: 'pdt_ent_q',
  DODO_LIVE_PRODUCT_STARTER_ANNUAL: 'pdt_starter_y', DODO_LIVE_PRODUCT_PRO_ANNUAL: 'pdt_pro_y', DODO_LIVE_PRODUCT_ENTERPRISE_ANNUAL: 'pdt_ent_y',
  VERCEL: '1', VERCEL_ENV: 'production',
};

/* ---- Supabase client over the in-memory database ---- */
const ident = (name: string) => { assert.match(name, /^[a-z_0-9]+$/); return `"${name}"`; };
const plain = (v: any) => v && typeof v === 'object' && !(v instanceof Date) && typeof v.toISOString !== 'function' ? JSON.stringify(v) : v?.toISOString ? v.toISOString() : v;
async function query(sql: string, args: any[]) {
  try { return { rows: (await db.query<any>(sql, args.map(plain))).rows, error: null as any }; }
  catch (e: any) { return { rows: [], error: { code: e.code, message: e.message } }; }
}
function from(table: string) {
  const args: any[] = [], where: string[] = [];
  const arg = (v: any) => `$${args.push(v)}`;
  let op = 'select', value: any = {}, conflict = '', ignore = false, order = '', limit = '', one = false;
  const run = async () => {
    const filter = where.length ? ` where ${where.join(' and ')}` : '';
    const keys = Object.keys(value).filter(k => value[k] !== undefined);
    let sql = `select to_jsonb(t) r from public.${ident(table)} t${filter}${order}${limit}`;
    if (op === 'update') sql = `update public.${ident(table)} t set ${keys.map(k => `${ident(k)}=${arg(value[k])}`)}${filter} returning to_jsonb(t) r`;
    if (op === 'insert' || op === 'upsert') {
      sql = `insert into public.${ident(table)} as t (${keys.map(ident)}) values (${keys.map(k => arg(value[k]))})`;
      if (op === 'upsert') sql += ` on conflict (${conflict.split(',').map(ident)}) do ${ignore ? 'nothing' : `update set ${keys.map(k => `${ident(k)}=excluded.${ident(k)}`)}`}`;
      sql += ' returning to_jsonb(t) r';
    }
    const { rows, error } = await query(sql, args);
    const list = rows.map((r: any) => r.r);
    return { data: error ? null : one ? list[0] || null : list, error };
  };
  const q: any = {
    select: () => q,
    eq: (k: string, v: any) => { where.push(`t.${ident(k)}=${arg(v)}`); return q; },
    neq: (k: string, v: any) => { where.push(`t.${ident(k)}<>${arg(v)}`); return q; },
    lte: (k: string, v: any) => { where.push(`t.${ident(k)}<=${arg(v)}`); return q; },
    is: (k: string, v: any) => { assert.equal(v, null); where.push(`t.${ident(k)} is null`); return q; },
    in: (k: string, v: any[]) => { where.push(`t.${ident(k)} in (${v.map(arg)})`); return q; },
    or: (text: string) => {
      const m = /^(\w+)\.is\.null,(\w+)\.lt\.(.+)$/.exec(text)!;
      where.push(`(t.${ident(m[1])} is null or t.${ident(m[2])}<${arg(m[3])})`); return q;
    },
    order: (k: string, o: any) => { order = ` order by t.${ident(k)}${o?.ascending === false ? ' desc' : ''}`; return q; },
    limit: (n: number) => { limit = ` limit ${Number(n)}`; return q; },
    insert: (v: any) => { op = 'insert'; value = v; return q; },
    update: (v: any) => { op = 'update'; value = v; return q; },
    upsert: (v: any, o: any) => { op = 'upsert'; value = v; conflict = o.onConflict; ignore = Boolean(o.ignoreDuplicates); return q; },
    single: () => { one = true; return q; }, maybeSingle: () => { one = true; return q; },
    then: (ok: any, bad: any) => run().then(ok, bad),
  };
  return q;
}
async function rpc(name: string, input: any) {
  const keys = Object.keys(input);
  const { rows, error } = await query(`select public.${ident(name)}(${keys.map((k, i) => `${ident(k)} => $${i + 1}`)}) r`, keys.map(k => input[k]));
  return { data: rows[0]?.r ?? null, error };
}

/* ---- Fake Paynow ---- */
const paynowSite = { pages: [] as { reference: string; amount: string; status: string }[], fail: false };
const signed = (fields: Record<string, string>) => new URLSearchParams({ ...fields, hash: createHash('sha512').update(`${Object.values(fields).join('')}key`).digest('hex').toUpperCase() }).toString();
const paynowNotice = (n: number) => {
  const page = paynowSite.pages[n - 1];
  return { reference: page.reference, amount: page.amount, paynowreference: String(9000 + n), pollurl: `https://www.paynow.co.zw/poll/${n}`, status: page.status };
};

/* ---- Fake Dodo ---- */
const dodo = { sessions: {} as any, subs: {} as any, pays: {} as any, calls: [] as string[], fail: '' as '' | 'timeout' | 'refuse', loseReply: false, n: 0 };
const month = (d: Date, k = 1) => { const x = new Date(d); x.setUTCMonth(x.getUTCMonth() + k); return x; };
function charge(s: any, type: string, amount: number, at: Date, extra: any = {}) {
  const id = `pay_${++dodo.n}`;
  const tax = Math.round(amount * 0.15);
  dodo.pays[id] = {
    payment_id: id, subscription_id: s.subscription_id, status: 'succeeded', currency: 'USD', total_amount: amount + tax, tax,
    charge_type: type, created_at: at.toISOString(), refund_status: null, is_update_payment_method: false,
    service_periods: [{ subscription_id: s.subscription_id, starts_at: at.toISOString(), ends_at: month(at, monthsOf(s.product_id)).toISOString() }], ...extra,
  };
  return id;
}
const frequency = (id: string) => monthsOf(id) === 12 ? { payment_frequency_count: 1, payment_frequency_interval: 'Year' } : { payment_frequency_count: monthsOf(id), payment_frequency_interval: 'Month' };
/** The customer finishes the hosted checkout. */
function complete(sessionId: string, at = new Date()) {
  const session = dodo.sessions[sessionId];
  const trial = session.subscription_data?.trial_period_days || 0;
  const s: any = {
    subscription_id: `sub_${++dodo.n}`, product_id: session.product_cart[0].product_id, quantity: 1, on_demand: false, status: 'active',
    ...frequency(session.product_cart[0].product_id), cancel_at_next_billing_date: false, metadata: session.metadata,
    created_at: at.toISOString(), next_billing_date: (trial ? new Date(at.getTime() + trial * DAY) : month(at, monthsOf(session.product_cart[0].product_id))).toISOString(),
  };
  dodo.subs[s.subscription_id] = s;
  if (!trial) charge(s, 'new', products[s.product_id], at);
  return s;
}
function renew(s: any) {
  if (s.scheduled) { s.product_id = s.scheduled; Object.assign(s, frequency(s.product_id)); delete s.scheduled; }
  const at = new Date(s.next_billing_date);
  s.next_billing_date = month(at, monthsOf(s.product_id)).toISOString();
  s.status = 'active';
  return charge(s, 'renewal', products[s.product_id], at);
}
async function dodoFetch(url: string, init: any) {
  if (String(url).startsWith('https://www.paynow.co.zw/')) {
    if (paynowSite.fail) throw new Error('timeout');
    const reply = (fields: Record<string, string>) => ({ ok: true, status: 200, text: async () => signed(fields) });
    const poll = /\/poll\/(\d+)$/.exec(String(url));
    if (poll) return reply(paynowNotice(Number(poll[1])));
    const sent = new URLSearchParams(init.body), n = paynowSite.pages.push({ reference: sent.get('reference')!, amount: sent.get('amount')!, status: 'Created' });
    return reply({ status: 'Ok', browserurl: `https://www.paynow.co.zw/pay/${n}`, pollurl: `https://www.paynow.co.zw/poll/${n}` });
  }
  const u = new URL(url), [, kind, id, action, extra] = u.pathname.split('/');
  assert.equal(u.origin, 'https://live.dodopayments.com');
  assert.equal(init.headers.Authorization, 'Bearer dodo_live_fake');
  const body = init.body ? JSON.parse(init.body) : null;
  const reply = (value: any, status = 200) => ({ ok: status < 300, status, text: async () => (value === null ? '' : JSON.stringify(value)) });
  if (init.method !== 'GET') {
    dodo.calls.push(`${init.method} ${u.pathname}`);
    if (dodo.fail === 'timeout') throw new Error('timeout');
    if (dodo.fail === 'refuse') return reply({}, 422);
  }
  const answer = (() => {
    if (kind === 'products') return reply({ product_id: id, is_recurring: true, price: {
      type: 'recurring_price', currency: 'USD', price: products[id], ...frequency(id),
      subscription_period_interval: 'Year', subscription_period_count: lasts, tax_inclusive: false, trial_period_days: 0 } });
    if (kind === 'checkouts') {
      const sessionId = `cks_${++dodo.n}`; dodo.sessions[sessionId] = body;
      return reply({ session_id: sessionId, checkout_url: `https://checkout.dodopayments.com/session/${sessionId}` });
    }
    if (kind === 'payments' && !id) return reply({ items: Object.values(dodo.pays)
      .filter((p: any) => p.subscription_id === u.searchParams.get('subscription_id') && u.searchParams.get('page_number') === '0')
      .map(({ tax: _t, service_periods: _s, ...p }: any) => p) });
    if (kind === 'payments') return reply(dodo.pays[id]);
    if (kind === 'subscriptions' && !id) return reply({ items: Object.values(dodo.subs) });
    const s = dodo.subs[id];
    if (init.method === 'PATCH') Object.assign(s, body);
    if (action === 'update-payment-method') return reply({ payment_link: 'https://checkout.dodopayments.com/card/1' });
    if (action === 'change-plan' && extra === 'scheduled') { delete s.scheduled; return reply(null); }
    if (action === 'change-plan') {
      assert.equal(body.on_payment_failure, 'prevent_change');
      if (body.effective_at === 'next_billing_date') s.scheduled = body.product_id;
      else {
        assert.equal(monthsOf(body.product_id), monthsOf(s.product_id), 'Dodo keeps the billing date only within one interval');
        assert.equal(body.proration_billing_mode, 'prorated_immediately_keep_cycle');
        charge(s, 'plan_change', Math.round((products[body.product_id] - products[s.product_id]) / 2), new Date());
        s.product_id = body.product_id;
      }
      return reply({ payment_id: null });
    }
    return reply(s);
  })();
  if (init.method !== 'GET' && dodo.loseReply) throw new Error('timeout');
  return answer;
}

/* ---- Load the production modules ---- */
const notices: string[] = [], alerts: string[] = [];
let actor: any;
const stubs: Record<string, any> = {
  supabase: { supabaseAdmin: () => ({ from, rpc }), hasServiceKey: () => true }, email: { appBaseUrl: () => 'https://app.test' },
  'notification-service': { adminUserIds: async () => [], notifyUsersByCategory: async (_o: any, _u: any, _c: any, title: string) => { notices.push(title); }, orgSlug: async () => 'slug', queueCategoryEmails: async () => {} },
  monitor: { recordMonitorEvent: async (e: any) => { alerts.push(e.message); } },
  auth: { apiAuth: async () => actor },
  'next/server': { NextResponse: { json: (body: any, o: any) => ({ body, status: o?.status || 200 }) } },
};
const cache: Record<string, any> = {};
const quiet = { ...console, error: () => {} };
function load(file: string): any {
  if (cache[file]) return cache[file];
  const exports = (cache[file] = {} as any);
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  vm.runInNewContext(code, {
    exports, module: { exports }, console: quiet, Date, URL, URLSearchParams, Buffer, AbortSignal, Response, Request, process: { env }, fetch: dodoFetch,
    require: (name: string) => {
      const base = name.split('/').pop()!;
      if (stubs[name]) return stubs[name];
      if (!name.startsWith('.') && !name.startsWith('@/')) return nodeRequire(name);
      if (stubs[base]) return stubs[base];
      return load(`${name.startsWith('@/') ? path.join('src', name.slice(2)) : path.join(path.dirname(file), name)}.ts`);
    },
  });
  return exports;
}
const cardRoute = load('src/app/api/[org]/billing/card/route.ts');
const billingRoute = load('src/app/api/[org]/billing/route.ts');
const payRoute = load('src/app/api/[org]/billing/pay/route.ts');
const webhookRoute = load('src/app/api/webhooks/dodo/live/route.ts');
const { processPaynowWebhook } = load('src/lib/paynow-billing.ts');
const lifecycle = load('src/lib/billing-lifecycle.ts');
const { runBillingSweep } = load('src/lib/billing-cron.ts');
const { readDodoPayment } = load('src/lib/dodo-billing.ts');
const { isZimbabwe, dodoLiveConfig } = load('src/lib/dodo-live-config.ts');

/* ---- Helpers ---- */
const ctx = { params: Promise.resolve({ org: 'slug' }) };
const post = (route: any, body: any) => route.POST({ url: 'https://app.test/api/slug/billing', json: async () => body }, ctx);
const card = (action: string, extra: any = {}) => post(cardRoute, { action, agreeRecurring: true, ...extra });
const get = async () => (await billingRoute.GET({}, ctx)).body;
const rows = async (sql: string, ...args: any[]) => (await db.query<any>(sql, args)).rows;
const sub = async () => (await rows('select * from billing_subscriptions where organization_id=$1', actor.orgId))[0];
const invoices = async () => rows('select * from billing_invoices where organization_id=$1 order by created_at', actor.orgId);
const set = (sql: string, ...args: any[]) => db.query(`update billing_subscriptions set ${sql} where organization_id='${actor.orgId}'`, args);
const later = (days: number) => new Date(Date.now() + days * DAY);
const near = (a: any, b: any, days = 0.01) => assert.ok(Math.abs(new Date(a).getTime() - new Date(b).getTime()) <= days * DAY, `${new Date(a).toISOString()} should be near ${new Date(b).toISOString()}`);
const after = (s: any, days: number) => new Date(new Date(s.next_billing_date).getTime() + days * DAY);
let eventId = 0;
async function webhook(type: string, data: any, id = `evt_${++eventId}`, badSignature = false) {
  const body = JSON.stringify({ type, data }), stamp = String(Math.floor(Date.now() / 1000));
  const sig = createHmac('sha256', badSignature ? Buffer.from('wrong') : secretBytes).update(`${id}.${stamp}.${body}`).digest('base64');
  return (await webhookRoute.POST(new Request('https://myla.test/api/webhooks/dodo/live', {
    method: 'POST', body, headers: { 'webhook-id': id, 'webhook-timestamp': stamp, 'webhook-signature': `v1,${sig}` } }))).status;
}
const changed = (s: any) => webhook('subscription.updated', { subscription_id: s.subscription_id });
const sessionOf = (url: string) => url.split('/').pop()!;

async function workspace(country = 'ZA') {
  const id = randomUUID();
  await db.query("insert into organizations (id,name,slug,country) values ($1,'Test',$2,$3)", [id, id, country]);
  actor = { orgId: id, orgSlug: 'slug', userId: null, role: 'OWNER', email: 'a@example.test', name: 'A' };
}
/** A workspace on its free trial, as onboarding leaves it. */
async function onTrial(country?: string) {
  await workspace(country);
  assert.equal((await post(billingRoute, { action: 'startTrial', planId: 'STARTER' })).status, 200);
}
async function subscribe() {
  const r = await card('subscribe');
  assert.equal(r.status, 200, r.body.error);
  const s = complete(sessionOf(r.body.url));
  assert.equal(await webhook('subscription.active', { subscription_id: s.subscription_id }), 200);
  return s;
}
/** Open a Paynow payment for the first unpaid invoice. */
async function paynow() { return post(payRoute, { invoiceId: (await invoices()).find(i => i.status !== 'paid')!.id }); }
const paidByPaynow = async () => lifecycle.activatePaidInvoice(JSON.parse(JSON.stringify((await invoices()).find(i => i.gateway === 'paynow' && i.status === 'pending'))), { gateway: 'paynow' });
/** A paying customer, partway through a month Dodo has collected. */
async function paying() {
  await onTrial();
  await set("status='locked', trial_ends_at=now()-interval '10 days', current_period_end=now()+interval '20 days'");
  return subscribe();
}

/** Zimbabwean customers can use either, so moving between them must not charge twice. */
async function switching() {
  // Card page opened, Paynow paid instead, then the card page finished as well.
  await onTrial('ZW');
  const opened = await card('subscribe');
  assert.equal((await get()).card.checkoutOpen, true);
  assert.equal((await paynow()).status, 200, 'an unfinished card page does not block Paynow');
  await paidByPaynow();
  const until = (await sub()).current_period_end; near(until, later(37.5), 1.6);
  dodo.fail = 'refuse'; alerts.length = 0;
  const s = complete(sessionOf(opened.body.url)); await changed(s);
  assert.equal(alerts.length, 1, 'support is told if the charge date cannot be moved');
  dodo.fail = ''; await runBillingSweep();
  near(s.next_billing_date, until); near((await sub()).current_period_end, until);
  await runBillingSweep(later(20)); assert.equal((await sub()).status, 'active');
  assert.equal((await invoices()).filter(i => i.status === 'paid').length, 1);
  alerts.length = 0; renew(s); await changed(s);
  assert.equal((await invoices()).filter(i => i.status === 'paid').length, 2); assert.equal(alerts.length, 0, 'the months do not overlap');
  near((await sub()).current_period_end, s.next_billing_date);

  // The same, but the customer opens the card page again: it is priced afresh.
  await onTrial('ZW');
  const before = await card('subscribe'); await paidByPaynow();
  const fresh = await card('subscribe');
  assert.notEqual(fresh.body.url, before.body.url);
  assert.ok(dodo.sessions[sessionOf(fresh.body.url)].subscription_data.trial_period_days >= 35);

  // Card finished but its webhook is late: Paynow is refused, not charged.
  await onTrial('ZW'); const late = complete(sessionOf((await card('subscribe')).body.url));
  const r = await paynow(); assert.equal(r.status, 409); assert.equal((await sub()).gateway, 'dodo');
  // While the card is active, and while its cancellation is pending, no Paynow.
  assert.equal((await post(payRoute, { start: true })).status, 409);
  await post(billingRoute, { action: 'cancel' });
  assert.equal((await post(payRoute, { start: true })).status, 409);

  // Card ended: back to Paynow, with the month starting at payment.
  late.status = 'cancelled'; await runBillingSweep(after(late, 0.2));
  assert.equal((await sub()).status, 'cancelled');
  assert.equal((await post(payRoute, { start: true })).status, 200);
  const count = (await invoices()).length;
  await runBillingSweep(); assert.equal((await sub()).status, 'cancelled', 'an unpaid return changes nothing');
  assert.equal((await post(payRoute, { start: true })).status, 200); assert.equal((await invoices()).length, count, 'one invoice, however often it is opened');
  await paidByPaynow();
  assert.equal((await sub()).status, 'active'); assert.equal((await sub()).gateway, 'paynow'); assert.equal((await sub()).cancelled_at, null);
  near((await sub()).current_period_end, month(new Date()));
  await changed(late); assert.equal((await sub()).status, 'active', 'the old card changes nothing');
  // And back to a card: nothing is charged until the Paynow month ends.
  const back = await subscribe();
  assert.ok(new Date(back.next_billing_date) >= month(new Date(Date.now() - DAY / 24))); assert.equal((await invoices()).filter(i => i.gateway === 'dodo').length, 0);

  // Locked, both pages opened and both paid today: access is right, and support
  // and the customer are told that one payment needs a refund.
  await onTrial('ZW');
  await set("status='locked', trial_ends_at=now()-interval '10 days', current_period_end=now()+interval '20 days'");
  const both = await card('subscribe'); assert.equal((await paynow()).status, 200); await paidByPaynow();
  assert.equal((await sub()).status, 'active'); alerts.length = 0; notices.length = 0;
  await changed(complete(sessionOf(both.body.url)));
  assert.ok(alerts.some(m => /same month/.test(m))); assert.ok(notices.some(m => /double payment/.test(m)));
  assert.equal((await sub()).status, 'active'); alerts.length = 0;

  // Card stopped early at Dodo with days left: Paynow continues from there.
  await onTrial('ZW'); const early = await subscribe(); early.status = 'cancelled'; await changed(early);
  assert.equal((await sub()).status, 'trialing');
  assert.equal((await post(payRoute, { start: true })).status, 200);
  const next = (await invoices()).find(i => i.status === 'pending')!; near(next.period_start, (await sub()).trial_ends_at);
  await paidByPaynow(); assert.equal((await sub()).status, 'trialing'); near((await sub()).current_period_end, next.period_end);
}

/** Paying for a package other than the one picked at sign-up. */
async function choosing() {
  const pay = async (planId: string) => post(payRoute, { invoiceId: (await invoices()).find(i => ['pending', 'failed'].includes(i.status))!.id, planId });
  const open = async () => (await invoices()).filter(i => i.status === 'pending');

  // Card, during the trial: nothing changes until the card is added.
  await onTrial('ZW');
  assert.equal((await get()).billing.canChoosePlan, true);
  assert.equal((await card('subscribe', { planId: 'GOLD' })).status, 400);
  const starter = await card('subscribe'), pro = await card('subscribe', { planId: 'PRO' });
  assert.notEqual(starter.body.url, pro.body.url);
  assert.equal(dodo.sessions[sessionOf(pro.body.url)].product_cart[0].product_id, 'pdt_pro');
  assert.equal((await card('subscribe', { planId: 'PRO' })).body.url, pro.body.url);
  assert.equal((await sub()).plan_id, 'STARTER');
  let s = complete(sessionOf(pro.body.url)); await changed(s);
  assert.equal((await sub()).plan_id, 'PRO'); assert.equal((await sub()).status, 'trialing');
  assert.equal((await get()).billing.canChoosePlan, false);
  assert.equal((await card('subscribe', { planId: 'STARTER' })).status, 409);
  renew(s); await changed(s);
  assert.equal((await invoices()).filter(i => i.status === 'paid')[0].amount_usd, '14.00');

  // Card, overdue: the chosen price is charged today.
  await onTrial(); await set("status='grace', trial_ends_at=now(), grace_until=now()+interval '3 days'");
  s = complete(sessionOf((await card('subscribe', { planId: 'ENTERPRISE' })).body.url)); await changed(s);
  assert.equal((await sub()).plan_id, 'ENTERPRISE'); assert.equal((await sub()).status, 'active');

  // Paynow, during the trial. Changing your mind leaves one open invoice.
  await onTrial('ZW');
  for (const p of ['PRO', 'STARTER', 'PRO', 'ENTERPRISE', 'PRO']) {
    assert.equal((await pay(p)).status, 200);
    assert.equal((await open()).length, 1); assert.equal((await open())[0].plan_id, p);
  }
  assert.equal((await open())[0].amount_usd, '14.00'); assert.equal((await sub()).plan_id, 'STARTER', 'leaving the page changes nothing');
  await paidByPaynow();
  assert.equal((await sub()).plan_id, 'PRO'); near((await sub()).current_period_end, month(new Date((await sub()).trial_ends_at)));
  assert.equal((await get()).billing.canChoosePlan, false);

  // The older Paynow page is paid after another package was opened: they get
  // what they paid for, and the other invoice is no longer owed.
  await onTrial('ZW'); await pay('STARTER'); const older = (await open())[0]; await pay('PRO');
  await lifecycle.activatePaidInvoice((await invoices()).find(i => i.id === older.id), { gateway: 'paynow' });
  assert.equal((await sub()).plan_id, 'STARTER'); assert.equal((await open()).length, 0);
  // The second page is paid too: kept on record for a refund, nothing changes.
  const replaced = (await invoices()).find(i => i.plan_id === 'PRO')!, ends = (await sub()).current_period_end; alerts.length = 0;
  await lifecycle.activatePaidInvoice(JSON.parse(JSON.stringify(replaced)), { gateway: 'paynow', gatewayReference: '77' });
  assert.equal((await sub()).plan_id, 'STARTER'); near((await sub()).current_period_end, ends);
  assert.ok(alerts.some(m => /one needs a refund/.test(m))); alerts.length = 0;
  // A late "cancelled" notice for a replaced page does not touch the new one.
  await onTrial('ZW'); await pay('STARTER'); const left = (await open())[0].id; await pay('PRO');
  await set("status='grace', grace_until=now()+interval '1 day'");
  await lifecycle.markInvoiceFailed((await invoices()).find(i => i.id === left), 'Paynow status Cancelled', 'Cancelled');
  assert.equal((await sub()).status, 'grace'); assert.equal((await open())[0].plan_id, 'PRO');

  // Paynow, locked: unlocks on the chosen package, for a month from today.
  await onTrial('ZW');
  await set("status='locked', trial_ends_at=now()-interval '10 days'");
  await db.query("update billing_invoices set status='failed', period_start=now()-interval '10 days', period_end=now()+interval '20 days' where organization_id=$1", [actor.orgId]);
  assert.equal((await pay('PRO')).status, 200); await runBillingSweep(); assert.equal((await sub()).status, 'locked');
  await paidByPaynow();
  assert.equal((await sub()).plan_id, 'PRO'); assert.equal((await sub()).status, 'active'); near((await sub()).current_period_end, month(new Date()));

  // Overdue: opening another package does not extend the three days.
  await onTrial('ZW'); await runBillingSweep(later(7.1)); assert.equal((await sub()).status, 'grace');
  const until = (await sub()).grace_until; await pay('STARTER'); await pay('PRO');
  await runBillingSweep(later(8)); near((await sub()).grace_until, until);
  await runBillingSweep(later(10.5)); assert.equal((await sub()).status, 'locked');

  // Paying customers use upgrade and downgrade instead.
  await set("status='active', current_period_end=now()+interval '20 days'");
  assert.equal((await pay('ENTERPRISE')).status, 409);
}

/** Every way to pay twice that Myla can see coming. */
async function doublePayments() {
  const site = paynowSite, last = () => site.pages.length, page = (n = last()) => site.pages[n - 1];
  const notify = (n: number) => processPaynowWebhook(signed(paynowNotice(n)));
  const paid = async () => (await invoices()).filter(i => i.status === 'paid').length;

  // Pressing Pay again shows the same page; two presses at once open one page.
  await onTrial('ZW'); let n = last();
  const one = await paynow(); assert.equal((await paynow()).body.url, one.body.url); assert.equal(last(), n + 1);
  await onTrial('ZW'); n = last();
  const race = await Promise.all([paynow(), paynow(), paynow()]);
  assert.equal(last(), n + 1, 'one Paynow page'); assert.ok(race.some(r => r.status === 200)); assert.ok(race.every(r => [200, 409].includes(r.status)));

  // Paid, but the notification is late: nothing else can be started.
  for (const again of [() => paynow(), () => card('subscribe'), () => post(billingRoute, { action: 'changePlan', planId: 'PRO' })]) {
    await onTrial('ZW'); await paynow(); page().status = 'Paid'; n = last(); const sessions = Object.keys(dodo.sessions).length;
    const r = await again(); assert.equal(r.status, 200); assert.equal(r.body.paid, true); assert.equal(r.body.url, undefined);
    assert.equal(last(), n); assert.equal(Object.keys(dodo.sessions).length, sessions); assert.equal(await paid(), 1);
    alerts.length = 0; await notify(n); assert.equal(await paid(), 1); assert.equal(alerts.length, 0, 'the late notification changes nothing');
  }
  // Lost notification: recorded on return from Paynow, or by the daily sweep.
  for (const recover of [() => post(payRoute, { check: true }), () => runBillingSweep(later(20))]) {
    await onTrial('ZW'); await paynow(); await runBillingSweep(later(7.1)); page().status = 'Paid';
    await recover(); assert.equal(await paid(), 1); assert.equal((await sub()).status, 'active');
  }

  // Money on its way, or Paynow silent: wait instead of guessing.
  await onTrial('ZW'); await paynow(); page().status = 'Sent';
  assert.equal((await paynow()).status, 409); assert.equal((await card('subscribe')).status, 409);
  site.fail = true; assert.equal((await paynow()).status, 503); assert.equal((await card('subscribe')).status, 503); site.fail = false;
  // Cancelled at Paynow: a new page, and a late notice about the old one is ignored.
  page().status = 'Cancelled'; n = last(); await set("status='grace', grace_until=now()+interval '2 days'");
  assert.equal((await paynow()).status, 200); assert.equal(last(), n + 1);
  await notify(n); assert.equal((await sub()).status, 'grace'); assert.equal((await invoices())[0].status, 'pending');
  // Paynow could not open a page: trying again works straight away.
  page().status = 'Cancelled'; site.fail = true; await db.query('update billing_invoices set poll_url=null, hosted_url=null where organization_id=$1', [actor.orgId]);
  assert.notEqual((await paynow()).status, 200); site.fail = false; assert.equal((await paynow()).status, 200);

  // The same invoice paid twice: the second payment is reported.
  const first = last(); page().status = 'Paid'; await notify(first); alerts.length = 0;
  site.pages.push({ ...page(), status: 'Paid' }); await notify(last());
  assert.equal(await paid(), 1); assert.ok(alerts.some(m => /paid twice/.test(m)));
  alerts.length = 0; page(first).status = 'Delivered'; await notify(first); assert.equal(alerts.length, 0, 'an update to the same payment is not a second one');

  // Another package picked after the first page was paid: the payment stands.
  await onTrial('ZW'); await paynow(); page().status = 'Paid';
  const other = await post(payRoute, { invoiceId: (await invoices())[0].id, planId: 'PRO' });
  assert.equal(other.body.paid, true); assert.equal((await sub()).plan_id, 'STARTER'); assert.equal(await paid(), 1);

  // An upgrade paid after it was cancelled is reported, not lost.
  await set("status='active', trial_ends_at=null, current_period_start=now()-interval '5 days', current_period_end=now()+interval '25 days'");
  assert.equal((await post(billingRoute, { action: 'changePlan', planId: 'PRO' })).status, 200);
  const due = (await invoices()).find(i => i.metadata.invoiceKind === 'plan_adjustment' && i.status === 'pending')!;
  assert.equal((await post(payRoute, { invoiceId: due.id })).status, 200); const up = last();
  assert.equal((await post(billingRoute, { action: 'cancelPlanChange' })).status, 200); assert.equal((await sub()).plan_id, 'STARTER');
  alerts.length = 0; page(up).status = 'Paid'; await notify(up); assert.ok(alerts.some(m => /cancelled plan change was paid/.test(m)));
  alerts.length = 0; await runBillingSweep(); assert.equal(alerts.length, 0, 'reported once');

  // Two card pages both finished: the second never renews.
  await onTrial(); const a = await card('subscribe'), b = await card('subscribe', { planId: 'PRO' });
  await changed(complete(sessionOf(a.body.url))); const extra = complete(sessionOf(b.body.url)); await changed(extra);
  assert.equal(extra.cancel_at_next_billing_date, true); alerts.length = 0;
}

/** Quarterly and annual payment, by card and Paynow. */
async function longerTerms() {
  const open = async () => (await invoices()).filter(i => i.status === 'pending');
  const payTerm = async (term: string, extra: any = {}) => post(payRoute, { invoiceId: (await invoices()).find(i => ['pending', 'failed'].includes(i.status))!.id, term, ...extra });
  const lock = () => set("status='locked', trial_ends_at=now()-interval '10 days', current_period_end=now()+interval '20 days'");
  const change = (body: any) => post(billingRoute, body);

  // Switched off: only monthly is shown or accepted.
  await onTrial('ZW');
  assert.equal((await get()).billing.terms.length, 1);
  assert.equal((await card('subscribe', { term: 'ANNUAL' })).status, 409); assert.equal((await payTerm('ANNUAL')).status, 409);
  env.BILLING_TERMS_ENABLED = 'true';
  assert.deepEqual([...(await get()).billing.terms.map((t: any) => t.prices.PRO)], [14, 37.8, 140]);
  assert.equal((await card('subscribe', { term: 'WEEKLY' })).status, 400); assert.equal((await payTerm('WEEKLY')).status, 400);
  // A product that is missing, duplicated, mispriced or that ends too soon is not sold.
  const keep = env.DODO_LIVE_PRODUCT_PRO_ANNUAL;
  for (const bad of ['', 'pdt_pro']) {
    env.DODO_LIVE_PRODUCT_PRO_ANNUAL = bad; assert.equal((await card('subscribe', { term: 'ANNUAL', planId: 'PRO' })).status, 409);
    assert.equal((await get()).card.terms.includes('ANNUAL'), false);
  }
  env.DODO_LIVE_PRODUCT_PRO_ANNUAL = keep;
  products.pdt_pro_y = 1400; assert.equal((await card('subscribe', { term: 'ANNUAL', planId: 'PRO' })).status, 503); products.pdt_pro_y = 14000;
  lasts = 1; assert.equal((await card('subscribe', { term: 'ANNUAL', planId: 'PRO' })).status, 503); lasts = 20; alerts.length = 0;

  // Card: every plan and period is charged, recorded and renewed at its price.
  for (const [planId, term, id] of [['STARTER', 'QUARTERLY', 'pdt_starter_q'], ['PRO', 'QUARTERLY', 'pdt_pro_q'], ['ENTERPRISE', 'QUARTERLY', 'pdt_ent_q'],
    ['STARTER', 'ANNUAL', 'pdt_starter_y'], ['PRO', 'ANNUAL', 'pdt_pro_y'], ['ENTERPRISE', 'ANNUAL', 'pdt_ent_y']]) {
    await onTrial(); await lock();
    const s = complete(sessionOf((await card('subscribe', { planId, term })).body.url)); assert.equal(s.product_id, id); await changed(s);
    assert.equal((await sub()).status, 'active'); assert.equal((await sub()).plan_id, planId); assert.equal((await get()).billing.term, term);
    near((await sub()).current_period_end, month(new Date(), monthsOf(id)));
    // Between renewals nothing is due, however many months pass.
    await runBillingSweep(after(s, -10)); assert.equal((await sub()).status, 'active');
    notices.length = 0; await runBillingSweep(after(s, -5)); await runBillingSweep(after(s, -4));
    assert.equal(notices.filter(n => /renews soon/.test(n)).length, 1, 'one warning before a large charge');
    const due = after(s, 0.2); renew(s); await runBillingSweep(due);
    const paid = (await invoices()).filter(i => i.status === 'paid');
    assert.deepEqual(paid.map(i => Math.round(i.amount_usd * 100)), [products[id], products[id]]); assert.ok(paid.every(i => i.metadata.term === term));
    near((await sub()).current_period_end, s.next_billing_date);
  }
  // Switching the offer off leaves existing customers renewing.
  await onTrial(); await lock();
  let s = complete(sessionOf((await card('subscribe', { term: 'ANNUAL' })).body.url)); await changed(s);
  env.BILLING_TERMS_ENABLED = 'false'; let due = after(s, 0.2); renew(s); await runBillingSweep(due);
  assert.equal((await sub()).status, 'active'); near((await sub()).current_period_end, s.next_billing_date);
  assert.deepEqual([...(await get()).billing.terms.map((t: any) => t.id)], ['MONTHLY', 'ANNUAL'], 'they still see their own period'); env.BILLING_TERMS_ENABLED = 'true';

  // During the trial nothing is charged, and a new period opens a new checkout.
  await onTrial(); const m = await card('subscribe'), y = await card('subscribe', { term: 'ANNUAL' }); assert.notEqual(m.body.url, y.body.url);
  assert.equal(dodo.sessions[sessionOf(y.body.url)].subscription_data.trial_period_days, 7);
  s = complete(sessionOf(y.body.url)); await changed(s); assert.equal((await sub()).status, 'trialing'); assert.equal((await get()).billing.term, 'ANNUAL');
  renew(s); await changed(s); near((await sub()).current_period_end, s.next_billing_date); assert.equal((await invoices()).pop().amount_usd, '60.00');

  // Annual upgrade: charged the difference now, same renewal date.
  await onTrial(); await lock(); s = complete(sessionOf((await card('subscribe', { term: 'ANNUAL' })).body.url)); await changed(s);
  const ends = s.next_billing_date;
  assert.equal((await change({ action: 'changePlan', planId: 'ENTERPRISE' })).status, 200);
  assert.equal((await sub()).plan_id, 'ENTERPRISE'); near((await sub()).current_period_end, ends);
  assert.deepEqual((await invoices()).filter(i => i.metadata.invoiceKind === 'plan_adjustment').map(i => i.amount_usd), ['100.00']);
  await db.query('update dodo_checkout_attempts set plan_change_requested_at=null where organization_id=$1', [actor.orgId]);

  // Changing the billing period: no charge now, one change at a time, can be undone.
  const pays = Object.keys(dodo.pays).length;
  assert.equal((await change({ action: 'changeTerm', term: 'ANNUAL' })).status, 409);
  assert.equal((await change({ action: 'changeTerm', term: 'DAILY' })).status, 400);
  assert.equal((await change({ action: 'changeTerm', term: 'QUARTERLY' })).status, 200);
  assert.equal(s.scheduled, 'pdt_ent_q'); assert.equal(Object.keys(dodo.pays).length, pays);
  assert.equal((await get()).card.pendingTerm, 'QUARTERLY'); near((await get()).card.pendingTermAt, ends);
  assert.equal((await change({ action: 'changePlan', planId: 'PRO' })).status, 409);
  await changed(s); assert.equal((await get()).card.pendingTerm, 'QUARTERLY', 'other news keeps it scheduled');
  assert.equal((await change({ action: 'cancelPlanChange' })).status, 200);
  assert.equal(s.scheduled, undefined); assert.equal((await get()).card.pendingTerm, null);
  await change({ action: 'changeTerm', term: 'MONTHLY' }); due = after(s, 0.2); renew(s); await runBillingSweep(due);
  assert.equal((await get()).billing.term, 'MONTHLY'); assert.equal((await get()).card.pendingTerm, null);
  assert.equal((await invoices()).pop().amount_usd, '26.00'); near((await sub()).current_period_end, s.next_billing_date);
  await change({ action: 'changePlan', planId: 'PRO' }); assert.equal((await change({ action: 'changeTerm', term: 'ANNUAL' })).status, 409, 'a downgrade is waiting');

  // Paynow: change your mind freely, one open invoice, then a year is paid.
  await onTrial('ZW');
  for (const [term, amount] of [['ANNUAL', '60.00'], ['MONTHLY', '6.00'], ['QUARTERLY', '16.20'], ['ANNUAL', '60.00']]) {
    const r = await payTerm(term); assert.equal(r.status, 200, r.body.error);
    assert.equal((await open()).length, 1); assert.equal((await open())[0].amount_usd, amount);
    assert.equal(Number(paynowSite.pages[paynowSite.pages.length - 1].amount).toFixed(2), amount);
  }
  const trial = (await sub()).trial_ends_at; await paidByPaynow();
  near((await sub()).current_period_end, month(new Date(trial), 12), 1.1);
  await runBillingSweep(new Date(new Date(trial).getTime() + 200 * DAY)); assert.equal((await sub()).status, 'active'); assert.equal((await open()).length, 0);
  // Upgrade partway: the difference is for the rest of the year.
  await set("trial_ends_at=null, current_period_start=now()-interval '182 days', current_period_end=now()+interval '183 days'");
  assert.equal((await change({ action: 'changePlan', planId: 'PRO' })).status, 200);
  const up = (await open()).find(i => i.metadata.invoiceKind === 'plan_adjustment')!; assert.ok(Math.abs(up.amount_usd - 40) < 0.5, up.amount_usd);
  assert.equal((await post(payRoute, { invoiceId: up.id, term: 'MONTHLY' })).status, 200); assert.equal((await invoices()).find(i => i.id === up.id).amount_usd, up.amount_usd);
  const until = (await sub()).current_period_end;
  paynowSite.pages[paynowSite.pages.length - 1].status = 'Paid'; await processPaynowWebhook(signed(paynowNotice(paynowSite.pages.length)));
  assert.equal((await sub()).plan_id, 'PRO'); near((await sub()).current_period_end, until); assert.equal((await get()).billing.term, 'ANNUAL');
  // The renewal is annual unless another period is picked when paying it.
  await runBillingSweep(later(183.1)); assert.equal((await open())[0].amount_usd, '140.00'); assert.equal((await open())[0].plan_id, 'PRO');
  assert.equal((await payTerm('QUARTERLY')).status, 200); assert.equal((await open())[0].amount_usd, '37.80');
  assert.equal((await open()).length, 1); const from = (await open())[0].period_start; await paidByPaynow();
  assert.equal((await get()).billing.term, 'QUARTERLY'); near((await sub()).current_period_end, month(new Date(from), 3), 1.1);

  // Locked: a year from today. Then a card: nothing is charged until it ends.
  await onTrial('ZW'); await lock(); await db.query("update billing_invoices set status='failed', period_start=now()-interval '10 days', period_end=now()+interval '20 days' where organization_id=$1", [actor.orgId]);
  assert.equal((await payTerm('ANNUAL', { planId: 'PRO' })).status, 200); await paidByPaynow();
  assert.equal((await sub()).status, 'active'); near((await sub()).current_period_end, month(new Date(), 12), 0.1);
  s = complete(sessionOf((await card('subscribe', { term: 'ANNUAL' })).body.url)); await changed(s);
  assert.ok(new Date(s.next_billing_date) >= month(new Date(Date.now() - DAY / 24), 12)); assert.equal((await sub()).status, 'active');

  // Both periods' pages are paid: one counts, the other is flagged for refund.
  await onTrial('ZW'); await payTerm('MONTHLY'); const older = (await open())[0], first = paynowSite.pages.length;
  await payTerm('ANNUAL'); paynowSite.pages[first].status = 'Paid'; await processPaynowWebhook(signed(paynowNotice(first + 1)));
  assert.equal((await get()).billing.term, 'ANNUAL'); alerts.length = 0;
  paynowSite.pages[first - 1].status = 'Paid'; await processPaynowWebhook(signed(paynowNotice(first)));
  assert.ok(alerts.length >= 1, 'the second payment is reported'); assert.ok(older.id);
  assert.equal((await get()).billing.term, 'ANNUAL'); alerts.length = 0;

  // The database refuses a price that belongs to another period.
  s = await paying(); const odd = charge(s, 'renewal', 6000, new Date(s.next_billing_date));
  assert.equal(await webhook('payment.succeeded', { payment_id: odd }), 503); delete dodo.pays[odd]; alerts.length = 0;
  delete env.BILLING_TERMS_ENABLED;
}

async function main() {
  await db.exec(readFileSync('scripts/fixtures/supabase-stub.sql', 'utf8'));
  for (const f of readdirSync('supabase/migrations').sort())
    await db.exec(`set search_path = public, extensions; ${readFileSync(`supabase/migrations/${f}`, 'utf8')}`);

  // Who is offered cards, and what is refused.
  for (const c of [null, '', 'zw', ' Zimbabwe ', 'ZWE']) assert.equal(isZimbabwe(c), true);
  for (const c of ['ZA', 'South Africa', 'OTHER']) assert.equal(isZimbabwe(c), false);
  await onTrial('ZW');
  assert.equal((await get()).card.available, true); assert.equal((await get()).card.paynow, true);
  assert.equal((await card('subscribe')).status, 200, 'cards work in Zimbabwe');
  await onTrial('South Africa');
  assert.equal((await get()).card.available, true); assert.equal((await get()).card.paynow, false);
  assert.equal((await paynow()).status, 409, 'Paynow is refused outside Zimbabwe');
  assert.equal((await post(payRoute, { start: true })).status, 409);
  assert.equal((await card('subscribe', { agreeRecurring: false })).status, 400);
  actor.role = 'MEMBER'; assert.equal((await card('subscribe')).status, 403); actor.role = 'OWNER';
  env.DODO_LIVE_BILLING_ENABLED = 'false';
  assert.equal((await get()).card.available, false);
  assert.equal((await card('subscribe')).status, 503);
  env.DODO_LIVE_BILLING_ENABLED = 'true';
  env.DODO_BILLING_TEST_MODE = 'true'; assert.equal(dodoLiveConfig().environment, 'live', 'test mode is refused on Vercel'); delete env.DODO_BILLING_TEST_MODE;
  env.DODO_LIVE_BILLING_ENABLED = 'false'; assert.equal((await paynow()).status, 200, 'Paynow stands in while cards are off'); env.DODO_LIVE_BILLING_ENABLED = 'true';
  await set("status='comped'"); assert.equal((await card('subscribe')).status, 409);
  const price = products.pdt_starter; products.pdt_starter = 700;
  await set("status='trialing'"); assert.equal((await card('subscribe')).status, 503, 'a wrong Dodo price is refused');
  products.pdt_starter = price; alerts.length = 0;

  // Subscribing during the trial: nothing charged, trial never shortened.
  await onTrial();
  const trialEnd = (await sub()).trial_ends_at;
  const first = await card('subscribe');
  assert.equal(dodo.sessions[sessionOf(first.body.url)].subscription_data.trial_period_days, 7);
  assert.equal((await card('subscribe')).body.url, first.body.url, 'a second click reuses the same checkout');
  let s = complete(sessionOf(first.body.url));
  assert.equal(await webhook('subscription.active', { subscription_id: s.subscription_id }, 'evt_bad', true), 401);
  assert.equal((await sub()).gateway, 'paynow');
  assert.equal(await webhook('subscription.active', { subscription_id: s.subscription_id }), 200);
  assert.equal((await sub()).gateway, 'dodo'); assert.equal((await sub()).status, 'trialing');
  assert.ok((await sub()).trial_ends_at >= trialEnd); near((await sub()).trial_ends_at, s.next_billing_date);
  assert.deepEqual((await invoices()).map(i => i.status), ['cancelled'], 'the Paynow invoice is withdrawn');
  assert.equal((await card('subscribe')).status, 409);
  assert.equal((await post(payRoute, { invoiceId: (await invoices())[0].id })).status, 409);
  let view = await get();
  assert.equal(view.card.mandate, true); near(view.card.nextChargeAt, s.next_billing_date);
  assert.equal((await post(billingRoute, { action: 'changePlan', planId: 'PRO' })).status, 409, 'no plan change before the first charge');
  // The first charge arrives; the same event twice records it once.
  await runBillingSweep(after(s, 0.1));
  assert.equal((await sub()).status, 'trialing', 'a day is allowed for the charge to be confirmed');
  const firstPay = renew(s);
  assert.equal(await webhook('payment.succeeded', { payment_id: firstPay }, 'evt_pay'), 200);
  assert.equal(await webhook('payment.succeeded', { payment_id: firstPay }, 'evt_pay'), 200);
  assert.equal(await webhook('subscription.renewed', { subscription_id: s.subscription_id }), 200);
  let paid = (await invoices()).filter(i => i.status === 'paid');
  assert.equal(paid.length, 1); assert.equal(paid[0].amount_usd, '6.00'); assert.equal(paid[0].metadata.dodoTaxMinor, 90);
  near((await sub()).current_period_end, s.next_billing_date);
  await runBillingSweep(new Date(new Date(paid[0].period_start).getTime() + 2 * DAY));
  assert.equal((await sub()).status, 'active');
  assert.equal((await invoices()).length, 2, 'the sweep creates no Paynow invoice');

  // Partway through a trial, Dodo's whole days end after ours: the customer
  // keeps that gap for free. Simultaneous events still record one payment.
  await onTrial(); await set('trial_ends_at=$1', later(2.4)); s = await subscribe();
  near(s.next_billing_date, later(3)); near((await sub()).trial_ends_at, s.next_billing_date); assert.equal((await sub()).status, 'trialing');
  const both = renew(s);
  assert.deepEqual(await Promise.all([webhook('payment.succeeded', { payment_id: both }), webhook('subscription.renewed', { subscription_id: s.subscription_id })]), [200, 200]);
  assert.equal((await invoices()).filter(i => i.status === 'paid').length, 1);
  // The card is added on the last day but checkout finishes after the trial ended.
  await onTrial(); await set('trial_ends_at=$1', later(0.5)); const slow = await card('subscribe');
  await runBillingSweep(later(0.6)); assert.equal((await sub()).status, 'grace');
  s = complete(sessionOf(slow.body.url)); await changed(s);
  assert.equal((await sub()).status, 'trialing'); near((await sub()).trial_ends_at, s.next_billing_date);

  // Locked, then subscribes: pays at once and unlocks only after payment.
  await onTrial();
  await set("status='locked', trial_ends_at=now()-interval '10 days', current_period_end=now()+interval '20 days'");
  const locked = await card('subscribe');
  assert.equal(dodo.sessions[sessionOf(locked.body.url)].subscription_data, undefined);
  s = complete(sessionOf(locked.body.url));
  const held = Object.values<any>(dodo.pays).pop(); held.status = 'processing';
  await changed(s);
  assert.equal((await sub()).status, 'locked', 'an active subscription is not proof of payment');
  held.status = 'succeeded';
  await webhook('payment.succeeded', { payment_id: held.payment_id });
  assert.equal((await sub()).status, 'active'); near((await sub()).current_period_end, s.next_billing_date);

  // Renewal, lost webhook: the daily sweep records it.
  let due = after(s, 0); renew(s);
  await runBillingSweep(new Date(due.getTime() + 0.2 * DAY));
  assert.equal((await sub()).status, 'active'); near((await sub()).current_period_end, s.next_billing_date);
  // A failed renewal: read-only, then locked, then restored by a new card.
  due = after(s, 0); s.status = 'on_hold';
  await runBillingSweep(new Date(due.getTime() + 0.2 * DAY));
  assert.equal((await sub()).status, 'past_due'); near((await sub()).grace_until, new Date(due.getTime() + 3 * DAY));
  assert.equal((await get()).card.needsCard, true);
  assert.match((await card('updateCard')).body.url, /^https:\/\/checkout\.dodopayments\.com\//);
  await runBillingSweep(new Date(due.getTime() + 3.1 * DAY));
  assert.equal((await sub()).status, 'locked');
  renew(s); await runBillingSweep(new Date(due.getTime() + 5 * DAY));
  assert.equal((await sub()).status, 'active');
  assert.equal((await invoices()).filter(i => i.status === 'paid').length, 3);

  // Dodo unreachable: nobody is locked on a guess.
  const outage = after(s, 10); const key = s.subscription_id; delete dodo.subs[key];
  const counts = await runBillingSweep(outage);
  assert.ok(counts.errors >= 1); assert.equal((await sub()).status, 'active'); dodo.subs[key] = s;

  // Finished checkout, no webhook at all: found on return, or by the sweep.
  for (const recover of [() => card('refresh'), () => runBillingSweep()]) {
    await onTrial(); complete(sessionOf((await card('subscribe')).body.url));
    await recover(); assert.equal((await sub()).gateway, 'dodo');
  }
  // Another workspace's subscription cannot be claimed.
  const mine = await sub(); await onTrial();
  await card('refresh', { subscriptionId: s.subscription_id });
  assert.equal((await sub()).gateway, 'paynow'); assert.equal(mine.gateway, 'dodo');
  const theirs = Object.values<any>(dodo.subs).find(x => x.metadata.myla_attempt_id === mine.metadata.dodoAttemptId);
  theirs.cancel_at_next_billing_date = true; await card('refresh', { subscriptionId: theirs.subscription_id });
  assert.equal((await rows('select cancelled_at from billing_subscriptions where organization_id=$1', mine.organization_id))[0].cancelled_at, null);

  // Checkout creation fails: the customer can simply try again.
  for (const fail of ['timeout', 'refuse'] as const) {
    await onTrial(); dodo.fail = fail;
    assert.equal((await card('subscribe')).status, 502); dodo.fail = '';
    assert.equal((await card('subscribe')).status, 200);
  }
  // Two clicks at the same moment make one checkout.
  await onTrial();
  const race = await Promise.all([card('subscribe'), card('subscribe')]);
  assert.equal(new Set(race.filter(r => r.status === 200).map(r => r.body.url)).size, 1);
  assert.equal((await rows("select count(*)::int n from dodo_checkout_attempts where organization_id=$1 and state<>'closed'", actor.orgId))[0].n, 1);

  // An expired link is replaced; if both are somehow finished, support is told.
  const oldLink = (await rows('select checkout_session_id from dodo_checkout_attempts where organization_id=$1 and state=$2', actor.orgId, 'session_open'))[0].checkout_session_id;
  await db.query("update dodo_checkout_attempts set created_at=now()-interval '2 days' where organization_id=$1", [actor.orgId]);
  const fresh = await card('subscribe'); assert.notEqual(sessionOf(fresh.body.url), oldLink);
  s = complete(oldLink); await changed(s);
  assert.equal((await sub()).gateway, 'dodo', 'a late completion still counts');
  alerts.length = 0; const second = complete(sessionOf(fresh.body.url)); assert.equal(await changed(second), 200);
  assert.ok(alerts.some(a => /two Dodo subscriptions/.test(a)));

  // Cancel, keep, cancel again; access lasts to the end of the paid month.
  s = await paying();
  dodo.loseReply = true; // Dodo accepts the change but the reply is lost.
  assert.equal((await post(billingRoute, { action: 'cancel' })).status, 200); dodo.loseReply = false;
  assert.equal(s.cancel_at_next_billing_date, true); assert.ok((await sub()).cancelled_at);
  assert.equal((await post(billingRoute, { action: 'keepSubscription' })).status, 200);
  assert.equal((await sub()).cancelled_at, null);
  dodo.fail = 'timeout';
  assert.equal((await post(billingRoute, { action: 'cancel' })).status, 502, 'an unconfirmed cancellation is not reported as done');
  dodo.fail = ''; assert.equal((await sub()).cancelled_at, null);
  await post(billingRoute, { action: 'cancel' });
  await runBillingSweep(after(s, -1)); assert.equal((await sub()).status, 'active');
  s.status = 'cancelled'; await runBillingSweep(after(s, 0.2));
  assert.equal((await sub()).status, 'cancelled'); assert.equal((await get()).card.mandate, false);
  // Coming back later starts a new subscription, charged today.
  const again = await subscribe();
  assert.equal((await sub()).status, 'active'); near((await sub()).current_period_end, again.next_billing_date, 1.1);
  await changed(s); assert.equal((await sub()).status, 'active', 'news about the old subscription changes nothing');

  // Upgrade now, downgrade at the next billing date.
  s = await paying(); const end = (await sub()).current_period_end;
  assert.equal((await post(billingRoute, { action: 'changePlan', planId: 'PRO' })).body.message, 'Pro is active now.');
  assert.equal((await post(billingRoute, { action: 'changePlan', planId: 'ENTERPRISE' })).status, 409, 'one change at a time');
  assert.equal((await sub()).plan_id, 'PRO'); near((await sub()).current_period_end, end);
  assert.deepEqual((await invoices()).filter(i => i.metadata.invoiceKind === 'plan_adjustment').map(i => i.amount_usd), ['4.00']);
  await db.query('update dodo_checkout_attempts set plan_change_requested_at=null where organization_id=$1', [actor.orgId]);
  assert.equal((await post(billingRoute, { action: 'changePlan', planId: 'STARTER' })).status, 200);
  assert.equal((await sub()).plan_id, 'PRO'); assert.equal((await sub()).pending_plan_id, 'STARTER');
  assert.equal((await post(billingRoute, { action: 'cancelPlanChange' })).status, 200);
  assert.equal(s.scheduled, undefined); assert.equal((await sub()).pending_plan_id, null);
  await post(billingRoute, { action: 'changePlan', planId: 'STARTER' });
  due = after(s, 0.1); renew(s); await runBillingSweep(due);
  assert.equal((await sub()).plan_id, 'STARTER'); assert.equal((await sub()).pending_plan_id, null);
  assert.equal((await invoices()).pop().amount_usd, '6.00');

  // Money that does not match is never recorded, and Dodo is asked to resend.
  alerts.length = 0; const odd = charge(s, 'renewal', 650, new Date(s.next_billing_date));
  assert.equal(await webhook('payment.succeeded', { payment_id: odd }), 503);
  assert.ok(alerts.some(a => /needs review/.test(a))); delete dodo.pays[odd];
  const check = charge(s, 'new', 0, new Date(), { is_update_payment_method: true });
  assert.equal(await webhook('payment.succeeded', { payment_id: check }), 200, 'a card check is not a payment');
  // Refunds are shown on the invoice.
  const last = (await invoices()).filter(i => i.status === 'paid').pop();
  dodo.pays[last.gateway_reference].refund_status = 'full';
  assert.equal(await webhook('refund.succeeded', { payment_id: last.gateway_reference }), 200);
  assert.equal((await rows('select status from billing_invoices where id=$1', last.id))[0].status, 'refunded');

  // An old Paynow link paid after moving to a card is recorded and flagged.
  await onTrial(); s = await subscribe(); alerts.length = 0;
  const old = (await invoices())[0];
  await lifecycle.activatePaidInvoice(old, { gateway: 'paynow' });
  assert.equal((await sub()).gateway, 'dodo'); assert.equal((await sub()).status, 'trialing'); assert.equal(alerts.length, 1);
  // A trial paid early through Paynow is respected before the card is charged.
  await onTrial(); await lifecycle.activatePaidInvoice((await invoices())[0], { gateway: 'paynow' });
  const prepaid = (await sub()).current_period_end; s = await subscribe();
  assert.ok(new Date(s.next_billing_date) >= prepaid); near((await sub()).current_period_end, s.next_billing_date);
  assert.equal((await sub()).status, 'trialing');
  await runBillingSweep(later(10)); assert.equal((await sub()).status, 'active');
  await switching();
  await choosing();
  await doublePayments();
  await longerTerms();
  // Complimentary status survives provider news.
  await set("status='comped'"); s.status = 'on_hold'; await runBillingSweep(after(s, 9)); assert.equal((await sub()).status, 'comped');

  // Dodo events for anything else are accepted and ignored.
  dodo.subs.sub_other = { subscription_id: 'sub_other', metadata: {} };
  assert.equal(await webhook('subscription.active', { subscription_id: 'sub_other' }), 200);
  assert.equal(await webhook('dispute.opened', {}), 200);

  // A plan-change charge that happens to equal a plan price adds no time.
  const start = new Date('2026-01-01T00:00:00Z'), lap = { subscription_id: 'sub_1', starts_at: start.toISOString(), ends_at: month(start).toISOString() };
  const p = { status: 'succeeded', subscription_id: 'sub_1', currency: 'USD', total_amount: 1400, tax: null, charge_type: 'plan_change', created_at: start.toISOString(), service_periods: [lap] };
  assert.equal(readDodoPayment(p, 'sub_1', 'ENTERPRISE', lap.ends_at).kind, 'adjustment');
  assert.equal(readDodoPayment(p, 'sub_1', 'PRO', start.toISOString()).kind, 'period');
  assert.equal(typeof readDodoPayment({ ...p, currency: 'EUR' }, 'sub_1', 'PRO', null), 'string');

  // Browsers cannot reach any of this directly.
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`);
    await assert.rejects(() => db.query("select observe_dodo_subscription('live',null,null,null,null,null,null,null,null)"), /permission denied/);
    await assert.rejects(() => db.query("select settle_dodo_payment('live',null,null,null,null,null,null,null,null,null,null,null)"), /permission denied/);
    await assert.rejects(() => db.query('select * from dodo_checkout_attempts'), /permission denied/);
    await db.exec('reset role');
  }
  await db.close();
  console.log('Dodo card subscription checks passed');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
