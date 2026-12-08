import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import type {VerifiedDodoPayment} from '../src/lib/dodo-payment-reconcile';

async function main() {
 let calls=0,rows=0,params:any, filters:Array<[string,string]>=[];
 let result:any={data:'applied',error:null};
 const q:any={select:()=>q,eq:(key:string,value:string)=>{filters.push([key,value]);return q;},maybeSingle:async()=>{rows++;return {data:{id:'a',organization_id:'org',environment:'live',product_id:'pdt_1',plan_id:'STARTER',state:'active',subscription_id:'sub_1',checkout_session_id:'cks_1'},error:null};}};
 const admin={from:()=>q,rpc:async(name:string,p:any)=>{calls++;assert.equal(name,'settle_verified_dodo_payment');params=p;return result;}};
 const env:any={},exports:any={};
 vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/dodo-live-billing-store.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
  {exports,require:(name:string)=>{assert.equal(name,'./supabase');return {supabaseAdmin:()=>admin};},process:{env}});
 const store=exports.dodoLiveBillingStore();
 const p:VerifiedDodoPayment={environment:'live',attemptId:'a',organizationId:'org',paymentId:'pay_1',subscriptionId:'sub_1',productId:'pdt_1',planId:'STARTER',amountMinor:600,taxMinor:0,periodStart:'2090-01-01Z',periodEnd:'2090-02-01Z'};
 await assert.rejects(()=>store.getAttempt('a'),/disabled/);await assert.rejects(()=>store.applyVerifiedPayment(p),/disabled/);assert.equal(calls,0);assert.equal(rows,0);
 env.DODO_LIVE_BILLING_ENABLED='true';await assert.rejects(()=>store.applyVerifiedPayment(p),/disabled/);
 env.BILLING_ATOMIC_SETTLEMENT_ENABLED='true';await assert.rejects(()=>store.applyVerifiedPayment(p),/disabled/);
 env.BILLING_RAIL_GUARD_ENABLED='true';await assert.rejects(()=>store.applyVerifiedPayment({...p,environment:'test'}),/environment mismatch/);assert.equal(calls,0);
 const a=await store.getAttempt('a');assert.equal(a.environment,'live');assert.deepEqual(filters,[['id','a'],['environment','live']]);
 assert.equal(await store.applyVerifiedPayment(p),'applied');assert.equal(params.p_org,'org');assert.equal(params.p_payment,'pay_1');assert.equal(params.p_total,600);
 result={data:'duplicate',error:null};assert.equal(await store.applyVerifiedPayment(p),'duplicate');
 result={data:null,error:{message:'conflict'}};await assert.rejects(()=>store.applyVerifiedPayment(p),/reconciliation/);
 console.log('Dodo live billing adapter gating checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
