import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as crypto from 'node:crypto';

async function main() {
  const cfg={mode:'live',paynowReady:true,paynowEffectiveKey:'test-only-key',paynowInitiateUrl:'https://www.paynow.co.zw/interface/initiatetransaction'};
  let completed=false, ackFailed=false, activations=0, marks=0, failures=0;
  const invoice:any={organization_id:'org',reference:'MYLA-TEST',amount_usd:'6.00',status:'pending',gateway_reference:null,metadata:{}};
  const billing:any={billingConfig:()=>cfg,billingActive:()=>true,baseUrl:()=> 'https://myla.test',
    shortHash:(s:string)=>crypto.createHash('sha256').update(s).digest('hex').slice(0,16),
    safeHashEqual:(a:string,b:string)=>a===b,recordWebhookEvent:async()=>!completed,
    markWebhookProcessed:async()=>{marks++;if(ackFailed)throw Error('database unavailable');completed=true;},
    getInvoiceByReference:async()=>invoice,recordBillingEvent:async()=>{},updateInvoice:async()=>{},
    billingError:(m:string,status:number)=>{throw Object.assign(new Error(m),{status});},
  };
  const mocks:any={'node:crypto':crypto,'./billing':billing,'./billing-lifecycle':{
    activatePaidInvoice:async()=>{activations++;invoice.status='paid';},markInvoiceFailed:async()=>{failures++;},
  },'./billing-plans':{PLAN_MAP:{}},'./monitor':{recordMonitorEvent:async()=>{}}};
  let pollStatus='Pending';
  let pollBody='';
  const exports:any={};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/paynow-billing.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
    {exports,require:(name:string)=>{assert.ok(name in mocks,name);return mocks[name];},Date,URL,URLSearchParams,Buffer,AbortSignal,fetch:async()=>({ok:true,text:async()=>pollBody})});
  const payload=(status:string)=>exports.buildMockPaynowPayload({reference:'MYLA-TEST',amount:'6.00',pollUrl:'https://www.paynow.co.zw/status',status,key:cfg.paynowEffectiveKey});
  const webhook=payload('Paid');
  pollBody=payload(pollStatus);
  let result=await exports.processPaynowWebhook(webhook);
  assert.equal(result.retry,true);assert.equal(activations,0);assert.equal(completed,false);
  pollStatus='Paid';pollBody=payload(pollStatus);ackFailed=true;
  await assert.rejects(()=>exports.processPaynowWebhook(webhook),/database unavailable/);
  assert.equal(activations,1);assert.equal(completed,false);
  ackFailed=false;result=await exports.processPaynowWebhook(webhook);
  assert.equal(result.duplicate,true);assert.equal(activations,1);assert.equal(completed,true);
  result=await exports.processPaynowWebhook(webhook);assert.equal(result.duplicate,true);assert.equal(activations,1);
  completed=false;invoice.status='pending';pollBody=payload('Paid').replace('6.00','7.00');
  result=await exports.processPaynowWebhook(webhook);assert.equal(result.retry,true);assert.equal(activations,1);
  await assert.rejects(()=>exports.processPaynowWebhook(webhook.replace('Paid','Failed')),/Invalid Paynow hash/);
  assert.equal(failures,0);
  console.log('Paynow polling, acknowledgement and retry checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
