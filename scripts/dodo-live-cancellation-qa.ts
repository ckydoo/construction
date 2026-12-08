import assert from 'node:assert/strict';
import {cancelDodoAtPeriodEnd} from '../src/lib/dodo-live-cancellation';
import {createDodoLiveClient} from '../src/lib/dodo-provider';
async function main(){
 const a={id:'attempt',organizationId:'org',productId:'pdt_1',subscriptionId:'sub_1'};
 let scheduled=false,patches=0,observations=0,fail=false,wrong=false;
 const snapshot=()=>({subscription_id:'sub_1',product_id:wrong?'pdt_wrong':'pdt_1',metadata:{myla_attempt_id:'attempt'},status:'active',cancel_at_next_billing_date:scheduled,next_billing_date:'2090-01-01T00:00:00Z'});
 const provider={subscription:async()=>snapshot(),cancelAtPeriodEnd:async()=>{patches++;if(fail)throw Error('timeout');scheduled=true;}};
 const store={observeSubscription:async(p:any)=>{assert.equal(p.cancelAtPeriodEnd,true);observations++;}};
 wrong=true;await assert.rejects(()=>cancelDodoAtPeriodEnd(a,provider,store));assert.equal(patches,0);wrong=false;
 fail=true;await assert.rejects(()=>cancelDodoAtPeriodEnd(a,provider,store));assert.equal(patches,1);assert.equal(observations,0);
 fail=false;await cancelDodoAtPeriodEnd(a,provider,store);assert.equal(patches,2);assert.equal(observations,1);
 await cancelDodoAtPeriodEnd(a,provider,store);assert.equal(patches,2);assert.equal(observations,2);
 let calls=0;
 const client=createDodoLiveClient('dodo_live_testonly',async (url:any,opts:any)=>{calls++;assert.equal(url,'https://live.dodopayments.com/subscriptions/sub_1');assert.equal(opts.method,'PATCH');assert.equal(opts.body,JSON.stringify({cancel_at_next_billing_date:true}));return new Response('{}',{status:200});});
 await client.cancelAtPeriodEnd('sub_1');assert.equal(calls,1);
 await assert.rejects(()=>client.cancelAtPeriodEnd('invalid/id'));assert.equal(calls,1);
 assert.throws(()=>createDodoLiveClient('dodo_test_wrong'));
 console.log('Dodo live cancellation confirmation checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
