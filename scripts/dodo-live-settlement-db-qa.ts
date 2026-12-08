import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {reconcileDodoPayment, type VerifiedDodoPayment} from '../src/lib/dodo-payment-reconcile';

async function main() {
 const db=new PGlite();
 await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
 create schema extensions; create function extensions.gen_random_uuid() returns uuid language sql as $$select gen_random_uuid()$$;
 create table public.organizations(id uuid primary key);
 create table public.billing_subscriptions(organization_id uuid primary key references public.organizations(id),plan_id text,status text,gateway text,
  cancelled_at timestamptz,trial_ends_at timestamptz,current_period_start timestamptz,current_period_end timestamptz,last_payment_at timestamptz,
  grace_until timestamptz,switch_deadline timestamptz,metadata jsonb default '{}',constraint billing_subscriptions_gateway_check check (gateway in ('none','stripe','paynow','dpo','mock')));
 create table public.billing_invoices(id uuid primary key,organization_id uuid not null references public.organizations(id),reference text,plan_id text,
  gateway text,status text,currency text,period_start timestamptz,period_end timestamptz,amount_usd numeric,due_at timestamptz,paid_at timestamptz,raw_status text,gateway_reference text,
  metadata jsonb default '{}',constraint billing_invoices_gateway_check check (gateway in ('stripe','paynow','dpo','mock')));
 insert into public.organizations values ('00000000-0000-4000-8000-000000000001');
 insert into public.billing_subscriptions(organization_id,plan_id,status,gateway,trial_ends_at) values ('00000000-0000-4000-8000-000000000001','STARTER','trialing','paynow','2090-01-01Z');`);
 await db.exec(await readFile('supabase/migrations/20261202000000_dodo_billing_staging.sql','utf8'));
 await db.exec(await readFile('supabase/migrations/20261204000000_dodo_atomic_settlement.sql','utf8'));
 await db.exec(await readFile('supabase/migrations/20261206000000_dodo_lifecycle.sql','utf8'));
 const org='00000000-0000-4000-8000-000000000001',attempt='00000000-0000-4000-8000-000000000002',invoice='00000000-0000-4000-8000-000000000003';
 await db.exec(`insert into dodo_checkout_attempts(id,organization_id,environment,plan_id,product_id,state,checkout_session_id)
 values('${attempt}','${org}','live','STARTER','pdt_1','session_open','cks_1');
 insert into billing_invoices(id,organization_id,reference,plan_id,gateway,status,currency,period_start,period_end,amount_usd)
 values('${invoice}','${org}','ref-1','STARTER','dodo','pending','USD','2090-01-01Z','2090-02-01Z',6);
 insert into dodo_billing_periods(attempt_id,invoice_id,period_start,period_end) values('${attempt}','${invoice}','2090-01-01Z','2090-02-01Z');`);
 const settle=(a=attempt,payment='pay_1',product='pdt_1',total=600,tax=0,start='2090-01-01Z',end='2090-02-01Z')=>db.query<any>(
  'select public.settle_verified_dodo_payment($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as result',[org,a,payment,'sub_1',product,'STARTER',start,end,total,tax]);
 await assert.rejects(()=>settle(attempt,'pay_1','pdt_other'));
 await assert.rejects(()=>settle(attempt,'pay_1','pdt_1',601));
 await assert.rejects(()=>settle(attempt,'pay_1','pdt_1',600,0,'2089-12-31Z'));
 await db.exec('begin'); assert.equal((await settle()).rows[0].result,'applied');await db.exec('rollback');
 assert.equal((await db.query<any>('select status from billing_invoices where id=$1',[invoice])).rows[0].status,'pending');
 assert.equal((await db.query<any>('select count(*)::int as n from dodo_payment_claims')).rows[0].n,0);
 // Exercise authenticated-provider reconciliation against the real SQL
 // transaction in an isolated database; these provider responses are mocks.
 const provider={payment:async()=>({payment_id:'pay_1',subscription_id:'sub_1',subscription_ids:['sub_1'],checkout_session_id:'cks_1',status:'succeeded',currency:'USD',is_multi_subscription:false,is_update_payment_method:false,refund_status:null,total_amount:600,tax:0,service_periods:[{subscription_id:'sub_1',starts_at:'2090-01-01Z',ends_at:'2090-02-01Z'}]}),
  subscription:async()=>({subscription_id:'sub_1',product_id:'pdt_1',quantity:1,on_demand:false,payment_frequency_count:1,payment_frequency_interval:'Month',metadata:{myla_attempt_id:attempt}})};
 const store={getAttempt:async(id:string)=>{const r=await db.query<any>('select * from dodo_checkout_attempts where id=$1',[id]);const a=r.rows[0];return a?{id:a.id,organizationId:a.organization_id,environment:a.environment,productId:a.product_id,planId:a.plan_id,state:a.state,subscriptionId:a.subscription_id,checkoutSessionId:a.checkout_session_id}:null;},
  applyVerifiedPayment:async(p:VerifiedDodoPayment)=>{const r=await db.query<any>('select public.settle_verified_dodo_payment($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as result',[p.organizationId,p.attemptId,p.paymentId,p.subscriptionId,p.productId,p.planId,p.periodStart,p.periodEnd,p.amountMinor,p.taxMinor]);return r.rows[0].result as 'applied'|'duplicate';}};
 assert.equal(await reconcileDodoPayment({environment:'live',paymentId:'pay_1',provider,store}),'applied');
 assert.equal(await reconcileDodoPayment({environment:'live',paymentId:'pay_1',provider,store}),'duplicate');
 const results=await Promise.all([settle(),settle()]);assert.deepEqual(results.map(x=>x.rows[0].result),['duplicate','duplicate']);
 await assert.rejects(()=>settle(attempt,'pay_1','pdt_1',700,100));
 await assert.rejects(()=>settle(attempt,'pay_2'));
 const sub=(await db.query<any>('select status,gateway,current_period_start,current_period_end from billing_subscriptions where organization_id=$1',[org])).rows[0];
 assert.equal(sub.status,'trialing');assert.equal(sub.gateway,'dodo');assert.equal(new Date(sub.current_period_start).toISOString(),'2090-01-01T00:00:00.000Z');
 // Authorize a future renewal; an overlapping Paynow invoice must block it.
 const next='00000000-0000-4000-8000-000000000004',paynow='00000000-0000-4000-8000-000000000005';
 await db.exec(`insert into billing_invoices(id,organization_id,reference,plan_id,gateway,status,currency,period_start,period_end,amount_usd)
 values('${next}','${org}','ref-2','STARTER','dodo','pending','USD','2090-02-01Z','2090-03-01Z',6),('${paynow}','${org}','paynow','STARTER','paynow','pending','USD','2090-02-01Z','2090-03-01Z',6);
 insert into dodo_billing_periods(attempt_id,invoice_id,period_start,period_end) values('${attempt}','${next}','2090-02-01Z','2090-03-01Z');`);
 await assert.rejects(()=>settle(attempt,'pay_renew','pdt_1',600,0,'2090-02-01Z','2090-03-01Z'));
 assert.equal((await db.query<any>('select status from billing_invoices where id=$1',[next])).rows[0].status,'pending');
 // Provider lifecycle observation never grants access from subscription.active.
 await db.exec(`update billing_subscriptions set status='locked',current_period_end=now()-interval '1 day' where organization_id='${org}';
 update billing_invoices set due_at=now()-interval '1 day' where id='${next}';`);
 const observe=(status:string,cancel=false)=>db.query<any>('select public.observe_verified_dodo_subscription($1,$2,$3,$4,$5,$6,$7) as result',[org,attempt,'sub_1','pdt_1',status,cancel,null]);
 assert.equal((await observe('active')).rows[0].result,'observed');
 assert.equal((await db.query<any>('select status from billing_subscriptions where organization_id=$1',[org])).rows[0].status,'locked');
 assert.equal((await observe('past_due')).rows[0].result,'observed');
 assert.equal((await db.query<any>('select status from billing_subscriptions where organization_id=$1',[org])).rows[0].status,'past_due');
 await db.exec(`update billing_subscriptions set status='active',current_period_end=now()+interval '5 days' where organization_id='${org}';`);
 await observe('on_hold');assert.equal((await db.query<any>('select status from billing_subscriptions where organization_id=$1',[org])).rows[0].status,'active');
 await observe('cancelled',true);const cancelled=(await db.query<any>('select status,cancelled_at from billing_subscriptions where organization_id=$1',[org])).rows[0];
 assert.equal(cancelled.status,'active');assert.ok(cancelled.cancelled_at);
 await db.exec('set role authenticated'); await assert.rejects(()=>observe('active')); await assert.rejects(()=>settle()); await assert.rejects(()=>db.query('select * from dodo_billing_periods'));await db.exec('reset role');
 await db.close();console.log('Dodo live settlement transaction checks passed (isolated database only)');
}
main().catch(e=>{console.error(e);process.exitCode=1});
