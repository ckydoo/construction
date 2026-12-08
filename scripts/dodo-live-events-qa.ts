import assert from 'node:assert/strict';
import {processDodoLiveEvent} from '../src/lib/dodo-live-events';
const attempt='00000000-0000-4000-8000-000000000001';
async function main(){
 let status='active',subId='sub_1', observed=0,paid=0;
 const provider={payment:async()=>({payment_id:'pay_1',status:'failed',subscription_id:'sub_1'}),subscription:async()=>({subscription_id:subId,product_id:'pdt_1',quantity:1,on_demand:false,payment_frequency_count:1,payment_frequency_interval:'Month',status,cancel_at_next_billing_date:false,next_billing_date:'2090-01-01T00:00:00Z',metadata:{myla_attempt_id:attempt}})};
 const store={getAttempt:async()=>({id:attempt,organizationId:'org',environment:'live' as const,productId:'pdt_1',planId:'STARTER' as const,state:'active',subscriptionId:'sub_1',checkoutSessionId:'cks_1'}),applyVerifiedPayment:async()=>{paid++;return 'applied' as const;},observeSubscription:async(p:any)=>{observed++;assert.equal(p.status,status);}};
 const event:any={environment:'live',event_id:'evt',event_type:'subscription.active',payload:{type:'subscription.active',data:{subscription_id:'sub_1'}},payload_sha256:'hash'};
 await processDodoLiveEvent(event,{provider,store});assert.equal(observed,1);assert.equal(paid,0,'active is not payment');
 status='past_due';await processDodoLiveEvent({...event,event_type:'subscription.past_due'},{provider,store});assert.equal(observed,2);assert.equal(paid,0);
 await processDodoLiveEvent({...event,event_type:'payment.failed',payload:{data:{payment_id:'pay_1'}}},{provider,store});assert.equal(observed,3);
 status='active';await assert.rejects(()=>processDodoLiveEvent({...event,event_type:'payment.failed',payload:{data:{payment_id:'pay_1'}}},{provider,store}));
 subId='sub_other';await assert.rejects(()=>processDodoLiveEvent(event,{provider,store}));assert.equal(observed,3);
 await assert.rejects(()=>processDodoLiveEvent({...event,environment:'test'},{provider,store}));
 await assert.rejects(()=>processDodoLiveEvent({...event,event_type:'payment.failed'},{provider,store}));
 console.log('Dodo verified subscription event checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
