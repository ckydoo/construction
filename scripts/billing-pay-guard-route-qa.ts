import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
async function main(){
 let guardCalls=0,external=0,fail=false;
 const env:any={BILLING_RAIL_GUARD_ENABLED:'true'};
 const mocks:any={'next/server':{NextResponse:{json:(body:any,opts:any)=>({body,status:opts?.status||200})}},
 '@/lib/billing-api':{billingAdmin:async()=>({a:{orgId:'org',orgSlug:'slug',email:'admin'}}),billingMutationError:()=>null,billingFailure:(e:any)=>({body:{error:e.message},status:e.status||500})},
 '@/lib/billing':{getInvoices:async()=>[{id:'i',gateway:'paynow',plan_id:'STARTER',metadata:{}}],getSubscription:async()=>({organization_id:'org'})},
 '@/lib/billing-lifecycle':{reopenInvoiceForCheckout:async(i:any)=>i},
 '@/lib/paynow-billing':{startPaynowCheckout:async()=>{external++;return {url:'https://example.test'};}},
 '@/lib/dpo-billing':{startDpoCheckout:async()=>{throw Error('wrong rail');}},
 '@/lib/billing-checkout-guard':{runGuardedBillingCheckout:async(x:any)=>{guardCalls++;assert.equal(x.organizationId,'org');assert.equal(x.invoiceId,'i');assert.equal(x.gateway,'paynow');if(fail)throw Object.assign(Error('blocked'),{status:409});return x.create();}}};
 const exports:any={};vm.runInNewContext(ts.transpileModule(readFileSync('src/app/api/[org]/billing/pay/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:(name:string)=>{assert.ok(name in mocks,name);return mocks[name];},process:{env}});
 const req={json:async()=>({invoiceId:'i'})},ctx={params:Promise.resolve({org:'slug'})};
 let r=await exports.POST(req,ctx);assert.equal(r.status,200);assert.equal(guardCalls,1);assert.equal(external,1);
 fail=true;r=await exports.POST(req,ctx);assert.equal(r.status,409);assert.equal(external,1);
 env.BILLING_RAIL_GUARD_ENABLED='false';r=await exports.POST(req,ctx);assert.equal(r.status,200);assert.equal(external,2);
 console.log('Billing checkout route guard opt-in checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
