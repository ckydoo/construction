import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
import {reconcileDodoGuard} from '../src/lib/dodo-guard-reconciliation';
async function main(){
 let ready=true,auth:any={a:{orgId:'org'}},rpcCalls=0,filters:Array<[string,unknown]>=[];
 const q:any={select:()=>q,eq:(k:string,v:unknown)=>{filters.push([k,v]);return q;},in:(k:string,v:unknown)=>{filters.push([k,v]);return q;},maybeSingle:async()=>filters.some(([k])=>k==='checkout_guard_id')?{data:{id:'attempt',product_id:'pdt_1',subscription_id:'sub_1'},error:null}:{data:{id:'guard'},error:null}};
 const db={from:()=>q,rpc:async(_n:string,p:any)=>{rpcCalls++;assert.equal(p.p_org,'org');return {data:'resolved',error:null};}};
 const provider={subscription:async()=>({subscription_id:'sub_1',product_id:'pdt_1',metadata:{myla_attempt_id:'attempt'},status:'cancelled'}),listSubscriptionPayments:async()=>[{payment_id:'pay_1',subscription_id:'sub_1',status:'succeeded'}]};
 const mocks:any={'next/server':{NextResponse:{json:(body:any,opt:any)=>({body,status:opt?.status||200})}},'@/lib/billing-api':{billingAdmin:async()=>auth,billingMutationError:()=>null},'@/lib/dodo-live-config':{dodoLiveConfig:()=>({ready,apiKey:'test'})},'@/lib/dodo-provider':{createDodoReader:()=>provider},'@/lib/dodo-guard-reconciliation':{reconcileDodoGuard},'@/lib/supabase':{supabaseAdmin:()=>db}};
 const exports:any={};vm.runInNewContext(ts.transpileModule(readFileSync('src/app/api/[org]/billing/dodo-reconcile/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:(n:string)=>{assert.ok(n in mocks,n);return mocks[n];},URL,process:{env:{DODO_GUARD_RECONCILIATION_ENABLED:'true'}}});
 const ctx={params:Promise.resolve({org:'slug'})};const req=(origin:string)=>({url:'https://myla.test/api/slug/billing/dodo-reconcile',headers:new Headers({origin,'content-type':'application/json'})});
 auth={error:{status:403}};assert.equal((await exports.POST(req('https://myla.test'),ctx)).status,403);assert.equal(rpcCalls,0);
 auth={a:{orgId:'org'}};ready=false;assert.equal((await exports.POST(req('https://myla.test'),ctx)).status,503);
 ready=true;assert.equal((await exports.POST(req('https://other.test'),ctx)).status,403);assert.equal(rpcCalls,0);
 filters=[];assert.equal((await exports.POST(req('https://myla.test'),ctx)).status,200);assert.equal(rpcCalls,1);assert.equal(filters.filter(([k,v])=>k==='organization_id'&&v==='org').length,2);
 console.log('Dodo reconciliation route authorization checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
