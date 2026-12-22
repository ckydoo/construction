import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { CHECKOUT_SWITCH_BLOCKED, hasProviderCheckout } from '../src/lib/billing-checkout-safety';

async function main() {
  assert.equal(hasProviderCheckout({}),false);
  for (const value of [{hosted_url:'https://pay.example'}, {poll_url:'https://poll.example'}, {gateway_reference:'ref'}, {metadata:{dpo:{transactionToken:'token'}}}]) assert.equal(hasProviderCheckout(value),true);
  let invoices:any[] = [], writes = 0, creates = 0, events = 0;
  const sub:any = {organization_id:'org',status:'trialing',last_payment_at:null,paynow_preferred:true,metadata:{gatewayPreference:'paynow'}};
  const mocks:any = {
    'next/server':{NextResponse:{json:(body:any,opts:any)=>({body,status:opts?.status || 200})}},
    '@/lib/billing-api':{billingAdmin:async()=>({a:{orgId:'org',email:'admin@example.test'}}),billingMutationError:()=>null,billingFailure:(e:any)=>({body:{error:e.message},status:e.status||500})},
    '@/lib/billing':{
      billingConfig:()=>({dpoReady:true}),getInvoices:async()=>invoices,getSubscription:async()=>sub,
      invoiceGateway:(s:any)=>s.metadata.gatewayPreference, iso:()=>'', notifyBilling:async()=>{},
      publicBilling:async()=>{}, recordBillingEvent:async()=>{events++;},
      upsertSubscription:async (_org:string,patch:any)=>{writes++;return {...sub,...patch};},
    },
    '@/lib/billing-lifecycle':{cancelSubscription:async()=>{},createSubscriptionInvoice:async()=>{creates++;},startNoCardTrial:async()=>{}},
    '@/lib/billing-plan-change':{cancelOpenPlanChange:async()=>{},requestPlanChange:async()=>{}},
    '@/lib/paynow-billing':{confirmNoPaynowPayment:async()=>({paid:false}),PAYMENT_CONFIRMED:''},
    '@/lib/dpo-billing':{revokeDpoCard:async()=>{}}, '@/lib/billing-plans':{isPlanId:()=>true},
    '@/lib/billing-checkout-safety':{hasProviderCheckout,CHECKOUT_SWITCH_BLOCKED},
    '@/lib/dodo-billing':{hasDodoMandate:()=>false},
  };
  const exports:any={};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/app/api/[org]/billing/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:(name:string)=>{assert.ok(name in mocks,name);return mocks[name];},Date});
  const ctx={params:Promise.resolve({org:'slug'})};
  const req=(gateway:string)=>({json:async()=>({action:'setGatewayPreference',gateway})});
  invoices=[{status:'pending',gateway:'paynow',hosted_url:'https://pay.example',metadata:{prepayAfterTrial:true}}];
  let result=await exports.POST(req('dpo'),ctx);
  assert.equal(result.status,409); assert.equal(result.body.error,CHECKOUT_SWITCH_BLOCKED);
  assert.equal(writes,0);assert.equal(creates,0);assert.equal(events,0);
  result=await exports.POST(req('paynow'),ctx);assert.equal(result.status,200);assert.equal(writes,1);
  writes=0;creates=0;events=0;
  invoices=[{status:'pending',gateway:'paynow',hosted_url:null,poll_url:null,gateway_reference:null,period_start:'2090-01-01Z',metadata:{prepayAfterTrial:true}}];
  result=await exports.POST(req('dpo'),ctx);assert.equal(result.status,200);assert.equal(writes,1);assert.equal(creates,1);
  console.log('Billing switch safety checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
