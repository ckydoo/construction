import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as crypto from 'node:crypto';
import {hasProviderCheckout,CHECKOUT_SWITCH_BLOCKED} from '../src/lib/billing-checkout-safety';

async function main() {
  let result:any={data:{id:1},error:null};
  const filters:Array<[string,string]>=[];
  const q:any={update:()=>q,eq:(key:string,value:string)=>{filters.push([key,value]);return q;},select:()=>q,maybeSingle:async()=>result};
  const mocks:any={'node:crypto':crypto,'./billing-checkout-safety':{hasProviderCheckout,CHECKOUT_SWITCH_BLOCKED},
    './supabase':{supabaseAdmin:()=>({from:()=>q})},'./email':{},'./notification-service':{},'./billing-plans':{}};
  const exports:any={};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/billing.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:(name:string)=>{assert.ok(name in mocks,name);return mocks[name];},Date,URL,process,Buffer});
  await exports.markWebhookProcessed('paynow','event-1');
  assert.deepEqual(filters,[['provider','paynow'],['event_id','event-1']]);
  result={data:null,error:{message:'database unavailable'}};
  await assert.rejects(()=>exports.markWebhookProcessed('paynow','event-1'),/Could not acknowledge/);
  result={data:null,error:null};
  await assert.rejects(()=>exports.markWebhookProcessed('paynow','event-1'),/Could not acknowledge/);
  console.log('Billing webhook acknowledgement failure checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
