import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { reconcileDodoPayment, type VerifiedDodoPayment } from '../src/lib/dodo-payment-reconcile';
import { ingestDodoTestWebhook, type DodoInboxEvent } from '../src/lib/dodo-webhook-inbox';
import { createHmac } from 'node:crypto';

async function main() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema extensions; create function extensions.gen_random_uuid() returns uuid language sql as $$select gen_random_uuid()$$;
    create table public.organizations(id uuid primary key);
    create table public.billing_subscriptions(organization_id uuid primary key, plan_id text not null, status text not null,
      cancelled_at timestamptz, trial_ends_at timestamptz, current_period_start timestamptz, current_period_end timestamptz,
      last_payment_at timestamptz, grace_until timestamptz);
    create table public.billing_invoices(id uuid primary key, organization_id uuid not null, plan_id text not null,
      gateway text not null, status text not null, currency text not null, period_start timestamptz not null,
      period_end timestamptz not null, amount_usd numeric not null, paid_at timestamptz, gateway_reference text, metadata jsonb not null default '{}');`);
  await db.exec(await readFile('supabase/migrations/20261202000000_dodo_billing_staging.sql', 'utf8'));
  await db.exec(await readFile('scripts/fixtures/dodo-test-settlement.sql', 'utf8'));
  await db.exec(`insert into organizations values ('00000000-0000-4000-8000-000000000001');
    insert into billing_subscriptions(organization_id,plan_id,status,trial_ends_at) values ('00000000-0000-4000-8000-000000000001','STARTER','trialing','2090-01-01Z');
    insert into dodo_checkout_attempts(id,organization_id,environment,plan_id,product_id,state,checkout_session_id)
      values ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','test','STARTER','pdt_1','session_open','cks_1');
    insert into billing_invoices(id,organization_id,plan_id,gateway,status,currency,period_start,period_end,amount_usd)
      values ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001','STARTER','dodo','pending','USD','2090-01-01Z','2090-02-01Z',6);`);
  const args = `'00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','pay_1','sub_1','2090-01-01Z','2090-02-01Z',690,90`;
  await assert.rejects(() => db.query(`select public.dodo_fixture_settle(${args.replace('690,90','691,90')})`));
  assert.equal((await db.query<any>('select status from billing_invoices')).rows[0].status, 'pending');
  await db.exec('begin');
  assert.equal((await db.query<any>(`select public.dodo_fixture_settle(${args}) as result`)).rows[0].result, 'applied');
  await db.exec('rollback');
  assert.equal((await db.query<any>('select count(*)::int as count from dodo_payment_claims')).rows[0].count, 0);
  assert.equal((await db.query<any>('select status from billing_invoices')).rows[0].status, 'pending');
  assert.equal((await db.query<any>(`select public.dodo_fixture_settle(${args}) as result`)).rows[0].result, 'applied');
  assert.equal((await db.query<any>(`select public.dodo_fixture_settle(${args}) as result`)).rows[0].result, 'duplicate');
  await assert.rejects(() => db.query(`select public.dodo_fixture_settle(${args.replace('690,90','700,100')})`));
  await assert.rejects(() => db.query(`select public.dodo_fixture_settle(${args.replace('pay_1','pay_2')})`));
  assert.equal((await db.query<any>('select count(*)::int as count from dodo_payment_claims')).rows[0].count, 1);
  const sub = (await db.query<any>('select status,current_period_start,current_period_end from billing_subscriptions')).rows[0];
  assert.equal(sub.status, 'trialing');
  assert.equal(new Date(sub.current_period_start).toISOString(), '2090-01-01T00:00:00.000Z');
  assert.equal((await db.query<any>('select status from billing_invoices')).rows[0].status, 'paid');
  // Exercise the real reconciliation helper against the transaction fixture,
  // with provider responses stubbed and no production database or network.
  await db.exec(`insert into organizations values ('00000000-0000-4000-8000-000000000011');
    insert into billing_subscriptions(organization_id,plan_id,status,trial_ends_at) values ('00000000-0000-4000-8000-000000000011','STARTER','trialing','2090-01-01Z');
    insert into dodo_checkout_attempts(id,organization_id,environment,plan_id,product_id,state,checkout_session_id)
      values ('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000011','test','STARTER','pdt_1','session_open','cks_2');
    insert into billing_invoices(id,organization_id,plan_id,gateway,status,currency,period_start,period_end,amount_usd)
      values ('00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000011','STARTER','dodo','pending','USD','2090-01-01Z','2090-02-01Z',6);`);
  const provider = {
    payment: async () => ({ payment_id:'pay_3', subscription_id:'sub_3', subscription_ids:['sub_3'], checkout_session_id:'cks_2', status:'succeeded', currency:'USD', is_multi_subscription:false, is_update_payment_method:false, refund_status:null, total_amount:690, tax:90, service_periods:[{subscription_id:'sub_3',starts_at:'2090-01-01T00:00:00Z',ends_at:'2090-02-01T00:00:00Z'}] }),
    subscription: async () => ({ subscription_id:'sub_3', product_id:'pdt_1', quantity:1, on_demand:false, payment_frequency_count:1, payment_frequency_interval:'Month', metadata:{myla_attempt_id:'00000000-0000-4000-8000-000000000012'} }),
  };
  const store = {
    getAttempt: async (id: string) => {
      const r = await db.query<any>('select * from dodo_checkout_attempts where id=$1', [id]);
      const x = r.rows[0];
      return x ? { id:x.id, organizationId:x.organization_id, environment:x.environment, productId:x.product_id, planId:x.plan_id, state:x.state, subscriptionId:x.subscription_id, checkoutSessionId:x.checkout_session_id } : null;
    },
    applyVerifiedPayment: async (x: VerifiedDodoPayment) => {
      const r = await db.query<any>('select public.dodo_fixture_settle($1,$2,$3,$4,$5,$6,$7,$8) as result', [x.attemptId,'00000000-0000-4000-8000-000000000013',x.paymentId,x.subscriptionId,x.periodStart,x.periodEnd,x.amountMinor,x.taxMinor]);
      return r.rows[0].result as 'applied' | 'duplicate';
    },
  };
  assert.equal(await reconcileDodoPayment({ environment:'test', paymentId:'pay_3', provider, store }), 'applied');
  assert.equal(await reconcileDodoPayment({ environment:'test', paymentId:'pay_3', provider, store }), 'duplicate');
  assert.equal((await db.query<any>("select status from billing_invoices where id='00000000-0000-4000-8000-000000000013'")).rows[0].status, 'paid');
  // Signed webhook -> persistent inbox -> provider verification -> idempotent
  // database transaction -> processed acknowledgement, all in isolation.
  const secretBytes = Buffer.from('test-only-signed-webhook-secret');
  const secret = `whsec_${secretBytes.toString('base64')}`;
  const body = JSON.stringify({type:'payment.succeeded',data:{payment_id:'pay_3',customer:{email:'not-stored@example.test'}}});
  const timestamp = String(Math.floor(Date.now()/1000));
  const signature = createHmac('sha256',secretBytes).update(`evt_test.${timestamp}.${body}`).digest('base64');
  const signedRequest = (sig = signature) => new Request('https://myla.test/api/webhooks/dodo',{method:'POST',body,headers:{'webhook-id':'evt_test','webhook-timestamp':timestamp,'webhook-signature':`v1,${sig}`}});
  const storeInbox = async (e: DodoInboxEvent) => {
    const r = await db.query<any>('insert into dodo_webhook_inbox(environment,event_id,event_type,payload,payload_sha256) values ($1,$2,$3,$4,$5) on conflict do nothing returning event_id',[e.environment,e.event_id,e.event_type,JSON.stringify(e.payload),e.payload_sha256]);
    if (r.rows.length) return 'inserted' as const;
    const old = await db.query<any>('select payload_sha256 from dodo_webhook_inbox where environment=$1 and event_id=$2',[e.environment,e.event_id]);
    return old.rows[0]?.payload_sha256 === e.payload_sha256 ? 'duplicate' as const : 'conflict' as const;
  };
  const config = { enabled:true, secret, store:storeInbox,
    process: async (e: DodoInboxEvent) => {
      if (e.event_type !== 'payment.succeeded') throw Error('unsupported');
      const data = e.payload.data as {payment_id?:string};
      if (!data.payment_id) throw Error('missing id');
      await reconcileDodoPayment({ environment:'test', paymentId:data.payment_id, provider, store });
    },
    markProcessed: async (e: DodoInboxEvent) => { await db.query('update dodo_webhook_inbox set processed_at=now() where environment=$1 and event_id=$2',[e.environment,e.event_id]); },
  };
  assert.equal((await ingestDodoTestWebhook(signedRequest(Buffer.alloc(32).toString('base64')),config)).status,401);
  assert.equal((await ingestDodoTestWebhook(signedRequest(),config)).status,200);
  assert.equal((await ingestDodoTestWebhook(signedRequest(),config)).status,200);
  const stored = (await db.query<any>("select payload,processed_at from dodo_webhook_inbox where event_id='evt_test'")).rows[0];
  assert.deepEqual(stored.payload,{type:'payment.succeeded',data:{payment_id:'pay_3'}});
  assert.ok(stored.processed_at);
  assert.equal((await db.query<any>("select count(*)::int as n from dodo_payment_claims where payment_id='pay_3'")).rows[0].n,1);
  await db.exec('set role authenticated');
  await assert.rejects(() => db.query(`select public.dodo_fixture_settle(${args})`));
  await db.exec('reset role');
  await db.close();
  console.log('Dodo local settlement transaction and replay checks passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
