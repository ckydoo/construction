import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { isPlanId } from '../src/lib/billing-plans';

async function main() {
  const cfg={ready:true,orgId:'org-one',origin:'https://myla.test',apiKey:'dodo_test_x',products:{STARTER:'pdt_1',PRO:'pdt_2',ENTERPRISE:'pdt_3'}};
  let auth:any={a:{orgId:'org-one',orgSlug:'one',email:'a@example.test',name:'A'}};
  let checkouts=0, patches=0, observed=0, confirmed=false, failPatch=false;
  const attempt={id:'00000000-0000-4000-8000-000000000001',subscription_id:'sub_1',product_id:'pdt_1'};
  const client={subscription:async()=>({subscription_id:'sub_1',product_id:'pdt_1',metadata:{myla_attempt_id:attempt.id},status:'active',cancel_at_next_billing_date:confirmed,next_billing_date:'2090-02-01T00:00:00Z'}),cancelAtPeriodEnd:async()=>{patches++; if(failPatch)throw Error('timeout'); confirmed=true;}};
  const q:any={select:()=>q,eq:()=>q,in:()=>q,maybeSingle:async()=>({data:attempt,error:null})};
  const mocks:any={
    'next/server':{NextResponse:{json:(body:any,opt:any)=>({body,status:opt?.status||200})}},
    '@/lib/billing-api':{billingAdmin:async()=>auth}, '@/lib/dodo-sandbox-config':{dodoSandboxConfig:()=>cfg},
    '@/lib/dodo-test-checkout-store':{dodoTestCheckoutStore:()=>({})}, '@/lib/dodo-test-event-store':{dodoTestEventStore:()=>({observeSubscription:async()=>{observed++;}})},
    '@/lib/dodo-test-checkout':{startDodoTestCheckout:async(v:any)=>{checkouts++;assert.equal(v.organizationId,'org-one');return {checkoutUrl:'https://test.checkout.dodopayments.com/session/cks_1'};}},
    '@/lib/dodo-test-client':{createDodoTestClient:()=>client}, '@/lib/billing-plans':{isPlanId}, '@/lib/supabase':{supabaseAdmin:()=>({from:()=>q})},
  };
  const exports:any={};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/app/api/[org]/billing/dodo-test/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:(name:string)=>{assert.ok(name in mocks,name);return mocks[name];},URL,Date,encodeURIComponent});
  const ctx={params:Promise.resolve({org:'one'})};
  const req=(body:any,origin='https://myla.test')=>({headers:new Headers({'origin':origin,'content-type':'application/json'}),json:async()=>body});
  let r=await exports.POST(req({action:'checkout',planId:'STARTER',confirmTest:true},'https://evil.test'),ctx);assert.equal(r.status,403);assert.equal(checkouts,0);
  r=await exports.POST(req({action:'checkout',planId:'STARTER',confirmTest:false}),ctx);assert.equal(r.status,400);assert.equal(checkouts,0);
  auth={a:{orgId:'another'}};r=await exports.POST(req({action:'checkout',planId:'STARTER',confirmTest:true}),ctx);assert.equal(r.status,404);assert.equal(checkouts,0);
  auth={error:{status:403}};r=await exports.POST(req({action:'checkout',planId:'STARTER',confirmTest:true}),ctx);assert.equal(r.status,403);
  auth={a:{orgId:'org-one',orgSlug:'one',email:'a@example.test',name:'A'}};
  r=await exports.POST(req({action:'checkout',planId:'STARTER',confirmTest:true}),ctx);assert.equal(r.status,200);assert.equal(checkouts,1);
  failPatch=true;r=await exports.POST(req({action:'cancel'}),ctx);assert.equal(r.status,503);assert.equal(observed,0);
  failPatch=false;r=await exports.POST(req({action:'cancel'}),ctx);assert.equal(r.status,200);assert.equal(patches,2);assert.equal(observed,1);
  r=await exports.POST(req({action:'cancel'}),ctx);assert.equal(r.status,200);assert.equal(patches,2,'confirmed cancellation must not be repeated');
  cfg.ready=false;r=await exports.POST(req({action:'checkout',planId:'STARTER',confirmTest:true}),ctx);assert.equal(r.status,404);assert.equal(checkouts,1);
  console.log('Dodo sandbox route authorization, origin, consent and cancellation checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
