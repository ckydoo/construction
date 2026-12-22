import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as crypto from 'node:crypto';
import {CHECKOUT_SWITCH_BLOCKED,hasProviderCheckout} from '../src/lib/billing-checkout-safety';

async function main() {
  let row:any, updates = 0, inserts = 0;
  const q:any={select:()=>q,eq:()=>q,neq:()=>q,limit:async()=>({data:[row],error:null}),
    update:()=>{updates++;return q;},insert:()=>{inserts++;return q;},single:async()=>({data:row,error:null})};
  const mocks:any={'node:crypto':crypto,'./billing-checkout-safety':{hasProviderCheckout,CHECKOUT_SWITCH_BLOCKED},
    './supabase':{supabaseAdmin:()=>({from:()=>q})},'./email':{},'./notification-service':{},
    './billing-plans':{BILLING_CURRENCY:'USD',PRICE_BOOK_VERSION:'V1',planAmountFixed:()=> '6.00',termOf:()=>'MONTHLY'}};
  // TypeScript transpilation resolves the same function executed by production,
  // while the DB is replaced by a deterministic query mock.
  const exports:any={};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/billing.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:(name:string)=>{assert.ok(name in mocks,name);return mocks[name];},Date,URL,process,Buffer});
  const input={orgId:'org',planId:'STARTER',gateway:'dpo',periodStart:'2090-01-01Z',periodEnd:'2090-02-01Z'};
  row={id:'invoice',gateway:'paynow',status:'pending',metadata:{},hosted_url:'https://pay.example'};
  await assert.rejects(()=>exports.findOrCreateInvoice(input),(e:any)=>e.status===409 && e.message===CHECKOUT_SWITCH_BLOCKED);
  assert.equal(updates,0); assert.equal(inserts,0);
  row={...row,hosted_url:null,poll_url:null,gateway_reference:null};
  const result=await exports.findOrCreateInvoice(input);
  assert.equal(result.created,false);assert.equal(updates,1);assert.equal(inserts,0);
  console.log('Billing invoice reissue safety checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
