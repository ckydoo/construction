import assert from 'node:assert/strict';
import {reconcileDodoGuard} from '../src/lib/dodo-guard-reconciliation';
import {createDodoReader} from '../src/lib/dodo-provider';
async function main(){
 const a={id:'attempt',organizationId:'org',guardId:'guard',productId:'pdt_1',subscriptionId:'sub_1'};
 let status='active',payments:any[]=[{payment_id:'pay_1',subscription_id:'sub_1',status:'succeeded'}],resolutions=0;
 const provider={subscription:async()=>({subscription_id:'sub_1',product_id:'pdt_1',metadata:{myla_attempt_id:'attempt'},status}),listSubscriptionPayments:async()=>payments};
 const store={resolve:async(p:any)=>{resolutions++;assert.deepEqual(p.successfulPayments,['pay_1']);return 'resolved' as const;}};
 await assert.rejects(()=>reconcileDodoGuard(a,provider,store));assert.equal(resolutions,0);
 status='cancelled';payments=[];await assert.rejects(()=>reconcileDodoGuard(a,provider,store));
 payments=[{payment_id:'pay_1',subscription_id:'sub_1',status:'processing'}];
 await assert.rejects(()=>reconcileDodoGuard(a,provider,store));assert.equal(resolutions,0);
 payments=[{payment_id:'pay_1',subscription_id:'sub_other',status:'succeeded'}];await assert.rejects(()=>reconcileDodoGuard(a,provider,store));
 payments=[{payment_id:'pay_1',subscription_id:'sub_1',status:'succeeded'},{payment_id:'pay_1',subscription_id:'sub_1',status:'failed'}];await assert.rejects(()=>reconcileDodoGuard(a,provider,store));
 payments=[{payment_id:'pay_1',subscription_id:'sub_1',status:'succeeded'}];assert.equal(await reconcileDodoGuard(a,provider,store),'resolved');assert.equal(resolutions,1);
 let calls=0;
 const reader=createDodoReader({environment:'test',apiKey:'dodo_test_mock',fetcher:async(url:any)=>{calls++;const u=new URL(url);assert.equal(u.searchParams.get('subscription_id'),'sub_1');const page=Number(u.searchParams.get('page_number'));return Response.json({items:page===0?Array.from({length:100},(_,i)=>({payment_id:`pay_${i}`})):[{payment_id:'pay_last'}]});}});
 assert.equal((await reader.listSubscriptionPayments('sub_1')).length,101);assert.equal(calls,2);
 const bad=createDodoReader({environment:'test',apiKey:'dodo_test_mock',fetcher:async()=>Response.json({unexpected:[]})});
 await assert.rejects(()=>bad.listSubscriptionPayments('sub_1'));
 await assert.rejects(()=>reader.listSubscriptionPayments('not-valid'));
 console.log('Dodo guard provider reconciliation checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
