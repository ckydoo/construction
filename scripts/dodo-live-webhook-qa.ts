import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {ingestDodoTestWebhook,type DodoInboxEvent} from '../src/lib/dodo-webhook-inbox';
import {processDodoLiveEvent} from '../src/lib/dodo-live-events';
import type {VerifiedDodoPayment} from '../src/lib/dodo-payment-reconcile';

async function main(){
 const attempt='00000000-0000-4000-8000-000000000001';
 const secretBytes=Buffer.from('test-only-live-webhook-secret');const secret='whsec_'+secretBytes.toString('base64');
 const timestamp=String(Math.floor(Date.now()/1000));let records=0,acks=0,settlements=0,fail=false;
 const seen=new Map<string,DodoInboxEvent>();
 const provider={payment:async()=>({payment_id:'pay_1',subscription_id:'sub_1',subscription_ids:['sub_1'],checkout_session_id:'cks_1',status:'succeeded',currency:'USD',is_multi_subscription:false,is_update_payment_method:false,refund_status:null,total_amount:600,tax:0,service_periods:[{subscription_id:'sub_1',starts_at:'2090-01-01Z',ends_at:'2090-02-01Z'}]}),
 subscription:async()=>({subscription_id:'sub_1',product_id:'pdt_1',quantity:1,on_demand:false,payment_frequency_count:1,payment_frequency_interval:'Month',metadata:{myla_attempt_id:attempt}})};
 const store={observeSubscription:async()=>{},getAttempt:async()=>({id:attempt,organizationId:'org',environment:'live' as const,productId:'pdt_1',planId:'STARTER' as const,state:'session_open',subscriptionId:null,checkoutSessionId:'cks_1'}),
 applyVerifiedPayment:async(p:VerifiedDodoPayment)=>{assert.equal(p.environment,'live');if(fail)throw Error('database failure');return ++settlements===1?'applied' as const:'duplicate' as const;}};
 const config={enabled:true,secret,environment:'live' as const,store:async(e:DodoInboxEvent)=>{records++;const old=seen.get(e.event_id);if(old)return old.payload_sha256===e.payload_sha256?'duplicate' as const:'conflict' as const;seen.set(e.event_id,e);return 'inserted' as const;},
  process:async(e:DodoInboxEvent)=>processDodoLiveEvent(e,{provider,store}),markProcessed:async()=>{acks++;}};
 const make=(type='payment.succeeded',id='evt_1',sigInvalid=false)=>{const body=JSON.stringify({type,data:{payment_id:'pay_1',email:'not stored'}});const sig=createHmac('sha256',secretBytes).update(`${id}.${timestamp}.${body}`).digest('base64');return new Request('https://myla.test/api/webhooks/dodo/live',{method:'POST',body,headers:{'webhook-id':id,'webhook-timestamp':timestamp,'webhook-signature':`v1,${sigInvalid?'invalid':sig}`}});};
 let r=await ingestDodoTestWebhook(make('payment.succeeded','bad',true),config);assert.equal(r.status,401);assert.equal(records,0);
 fail=true;r=await ingestDodoTestWebhook(make(),config);assert.equal(r.status,503);assert.equal(acks,0);
 fail=false;r=await ingestDodoTestWebhook(make(),config);assert.equal(r.status,200);assert.equal(acks,1);
 r=await ingestDodoTestWebhook(make(),config);assert.equal(r.status,200);assert.equal(settlements,2);
 assert.equal(seen.get('evt_1')?.environment,'live');assert.deepEqual(seen.get('evt_1')?.payload,{type:'payment.succeeded',data:{payment_id:'pay_1'}});
 r=await ingestDodoTestWebhook(make('subscription.active','evt_2'),config);assert.equal(r.status,503);assert.equal(acks,2);
 r=await ingestDodoTestWebhook(make(),{...config,enabled:false});assert.equal(r.status,503);
 console.log('Dodo gated live webhook verification and retry checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
