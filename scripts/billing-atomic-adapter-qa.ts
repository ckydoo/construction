import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

async function main() {
 let response:any={data:'applied',error:null}, calls=0, notifications=0, events=0, updates=0, args:any;
 const sub={organization_id:'org',status:'trialing'};
 const billing:any={getSubscription:async()=>sub,billingError:(message:string,status:number)=>{throw Object.assign(new Error(message),{status});},
   notifyBilling:async()=>{notifications++;},recordBillingEvent:async()=>{events++;},updateInvoice:async()=>{updates++;},upsertSubscription:async()=>{updates++;}};
 const mocks:any={'./billing':billing,'./monitor':{recordMonitorEvent:async()=>{}},'./billing-plans':{PLAN_MAP:{},TRIAL_DAYS:7},'./billing-checkout-safety':{invoiceIsPayable:()=>true},'./supabase':{supabaseAdmin:()=>({rpc:async(name:string,params:any)=>{assert.equal(name,'settle_verified_billing_invoice');calls++;args=params;return response;}})}};
 const exports:any={}, env={BILLING_ATOMIC_SETTLEMENT_ENABLED:'true'};
 vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/billing-lifecycle.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
  {exports,require:(name:string)=>{assert.ok(name in mocks,name);return mocks[name];},process:{env},Date});
 const invoice={id:'invoice',organization_id:'org',reference:'ref',amount_usd:'6.00',period_start:'2090-01-01T00:00:00Z',period_end:'2090-02-01T00:00:00Z',metadata:{}};
 let result=await exports.activatePaidInvoice(invoice,{gateway:'paynow',gatewayReference:'pn-1'});
 assert.equal(result,sub);assert.equal(calls,1);assert.equal(args.p_expected_reference,'ref');assert.equal(args.p_expected_amount,'6.00');
 assert.equal(args.p_expected_period_start,invoice.period_start);assert.equal(args.p_gateway_reference,'pn-1');assert.equal(notifications,1);assert.equal(events,1);assert.equal(updates,0);
 response={data:'duplicate',error:null};await exports.activatePaidInvoice(invoice,{gateway:'paynow',gatewayReference:'pn-1'});assert.equal(notifications,1);assert.equal(events,1);
 response={data:null,error:{message:'missing function'}};await assert.rejects(()=>exports.activatePaidInvoice(invoice,{gateway:'paynow'}),(e:any)=>e.status===503);
 assert.equal(updates,0,'RPC failure must never fall back to legacy writes');
 console.log('Atomic settlement adapter opt-in and fail-closed checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
