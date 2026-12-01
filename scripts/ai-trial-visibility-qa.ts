import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {aiSubscriptionAllowed} from '../src/lib/ai-entitlement';

async function main(){
 const source=readFileSync('src/app/[org]/ai-assistant/page.tsx','utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 for(const status of ['trialing','trial_required','active','comped','past_due','locked',undefined]){
  let lookedUp=false;
  const exports:any={};
  const mocks:Record<string,any>={
   '@/lib/auth':{requireOrg:async()=>({orgId:'workspace-id',role:'OWNER',config:{}})},
   '@/lib/billing':{getSubscription:async(id:string)=>{assert.equal(id,'workspace-id');lookedUp=true;return status?{status}:null;}},
   '@/lib/ai-entitlement':{aiSubscriptionAllowed},
   '@/lib/ai-assistant':{visibleAIModes:()=>['quotation']},
   '@/lib/ask-myla':{mylaResources:()=>[]},
   '@/components/AIAssistant':{default:()=>null},
   'next/navigation':{redirect:(url:string)=>{throw new Error(`REDIRECT:${url}`);}},
   'react/jsx-runtime':{jsx:(_component:any,props:any)=>({props})},
  };
  vm.runInNewContext(compiled,{exports,require:(id:string)=>{assert.ok(id in mocks,id);return mocks[id];}});
  if(aiSubscriptionAllowed(status))assert.equal((await exports.default({params:Promise.resolve({org:'company'})})).props.org,'company');
  else await assert.rejects(()=>exports.default({params:Promise.resolve({org:'company'})}),/REDIRECT:\/company\/dashboard/);
  assert.ok(lookedUp,'page checks persisted subscription without relying on optional auth billing');
 }
 const shell=readFileSync('src/components/AppShell.tsx','utf8');
 assert.ok(shell.includes("s.id==='ai-assistant' && (!aiSubscriptionAllowed(meta.billing?.status)"));
 assert.ok(shell.includes('navGroups.flatMap'),'shared navigation drives mobile and desktop');
 const assistant=readFileSync('src/components/AIAssistant.tsx','utf8');
 assert.ok(assistant.includes('if(!aiSubscriptionAllowed(meta.billing?.status))return null;'));
 console.log('PASS: 7 mocked server-page subscription cases; navigation and client guard wiring. Not live/browser acceptance.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
