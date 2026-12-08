import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { ingestDodoTestWebhook, type DodoInboxEvent } from '../src/lib/dodo-webhook-inbox';
import { processDodoTestEvent } from '../src/lib/dodo-test-events';
import type { VerifiedDodoPayment } from '../src/lib/dodo-payment-reconcile';

async function main() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema extensions; create function extensions.gen_random_uuid() returns uuid language sql as $$select gen_random_uuid()$$;
    create table organizations(id uuid primary key); create table billing_invoices(id uuid primary key, status text not null);`);
  await db.exec(await readFile('supabase/migrations/20261202000000_dodo_billing_staging.sql','utf8'));
  const org='00000000-0000-4000-8000-000000000001', attemptId='00000000-0000-4000-8000-000000000002';
  await db.exec(`insert into organizations values ('${org}'); insert into billing_invoices values ('00000000-0000-4000-8000-000000000003','pending');
    insert into dodo_checkout_attempts(id,organization_id,environment,plan_id,product_id,state,checkout_session_id)
    values ('${attemptId}','${org}','test','STARTER','pdt_1','session_open','cks_1');`);
  let subscription:any = { subscription_id:'sub_1',product_id:'pdt_1',quantity:1,on_demand:false,payment_frequency_count:1,payment_frequency_interval:'Month',metadata:{myla_attempt_id:attemptId},status:'active',cancel_at_next_billing_date:false,next_billing_date:'2090-02-01T00:00:00Z' };
  const payment = { payment_id:'pay_1',subscription_id:'sub_1',subscription_ids:['sub_1'],checkout_session_id:'cks_1',status:'succeeded',currency:'USD',is_multi_subscription:false,is_update_payment_method:false,refund_status:null,total_amount:600,tax:0,service_periods:[{subscription_id:'sub_1',starts_at:'2090-01-01T00:00:00Z',ends_at:'2090-02-01T00:00:00Z'}] };
  const provider = {payment:async()=>payment,subscription:async()=>subscription};
  const store = {
    getAttempt:async(id:string)=>{const x=(await db.query<any>('select * from dodo_checkout_attempts where id=$1',[id])).rows[0];return x?{id:x.id,organizationId:x.organization_id,environment:x.environment,productId:x.product_id,planId:x.plan_id,state:x.state,subscriptionId:x.subscription_id,checkoutSessionId:x.checkout_session_id}:null;},
    applyVerifiedPayment:async(p:VerifiedDodoPayment)=>{const r=await db.query<any>('select record_dodo_test_payment($1,$2,$3,$4,$5,$6,$7) as result',[p.attemptId,p.paymentId,p.subscriptionId,p.amountMinor,p.taxMinor,p.periodStart,p.periodEnd]);return r.rows[0].result as 'applied'|'duplicate';},
    observeSubscription:async(p:any)=>{await db.query('update dodo_checkout_attempts set subscription_id=$1,provider_status=$2,cancel_at_period_end=$3,next_billing_at=$4 where id=$5',[p.subscriptionId,p.status,p.cancelAtPeriodEnd,p.nextBillingAt,p.attemptId]);},
  };
  const key=Buffer.from('local-test-webhook-key'); const secret=`whsec_${key.toString('base64')}`;
  const request=(id:string,type:string,data:any, bad=false)=>{const body=JSON.stringify({type,data}), timestamp=String(Math.floor(Date.now()/1000));const sig=createHmac('sha256',key).update(`${id}.${timestamp}.${body}`).digest('base64');return new Request('https://test.invalid',{method:'POST',body,headers:{'webhook-id':id,'webhook-timestamp':timestamp,'webhook-signature':`v1,${bad?Buffer.alloc(32).toString('base64'):sig}`}});};
  const inbox=async(e:DodoInboxEvent)=>{const r=await db.query<any>('insert into dodo_webhook_inbox(environment,event_id,event_type,payload,payload_sha256) values ($1,$2,$3,$4,$5) on conflict do nothing returning event_id',[e.environment,e.event_id,e.event_type,JSON.stringify(e.payload),e.payload_sha256]);if(r.rows.length)return 'inserted' as const;const old=await db.query<any>('select payload_sha256 from dodo_webhook_inbox where environment=$1 and event_id=$2',[e.environment,e.event_id]);return old.rows[0]?.payload_sha256===e.payload_sha256?'duplicate' as const:'conflict' as const;};
  const config={enabled:true,secret,store:inbox,process:(e:DodoInboxEvent)=>processDodoTestEvent(e,{provider,store,allowedOrganizationId:org}),markProcessed:async(e:DodoInboxEvent)=>{await db.query('update dodo_webhook_inbox set processed_at=now() where event_id=$1',[e.event_id]);}};
  assert.equal((await ingestDodoTestWebhook(request('evt_bad','payment.succeeded',{payment_id:'pay_1'},true),config)).status,401);
  assert.equal((await ingestDodoTestWebhook(request('evt_active','subscription.active',{subscription_id:'sub_1'}),config)).status,200);
  assert.equal((await ingestDodoTestWebhook(request('evt_pay','payment.succeeded',{payment_id:'pay_1',card_last_four:'1234'}),config)).status,200);
  assert.equal((await ingestDodoTestWebhook(request('evt_pay','payment.succeeded',{payment_id:'pay_1',card_last_four:'1234'}),config)).status,200);
  assert.equal((await db.query<any>('select count(*)::int as n from dodo_test_payments')).rows[0].n,1);
  assert.equal((await db.query<any>('select status from billing_invoices')).rows[0].status,'pending');
  const saved=(await db.query<any>("select payload from dodo_webhook_inbox where event_id='evt_pay'")).rows[0].payload;
  assert.equal(saved.data.card_last_four,undefined);
  subscription={...subscription,cancel_at_next_billing_date:true};
  assert.equal((await ingestDodoTestWebhook(request('evt_cancel','subscription.updated',{subscription_id:'sub_1'}),config)).status,200);
  assert.equal((await db.query<any>('select cancel_at_period_end from dodo_checkout_attempts')).rows[0].cancel_at_period_end,true);
  const wrongOrg={...config,process:(e:DodoInboxEvent)=>processDodoTestEvent(e,{provider,store,allowedOrganizationId:'00000000-0000-4000-8000-000000000099'})};
  assert.equal((await ingestDodoTestWebhook(request('evt_foreign','subscription.active',{subscription_id:'sub_1'}),wrongOrg)).status,503);
  assert.equal((await ingestDodoTestWebhook(request('evt_unknown','refund.succeeded',{payment_id:'pay_1'}),config)).status,503);
  await db.exec('set role authenticated');
  await assert.rejects(()=>db.exec('select * from dodo_test_payments'));
  await db.exec('reset role'); await db.close();
  console.log('Dodo sandbox webhook + payment isolation checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
