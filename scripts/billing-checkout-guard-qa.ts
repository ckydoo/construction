import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
async function main(){
 let calls:string[]=[],creates=0, reserveError=false,markError=false,createError=false;
 const env:any={};
 const admin={rpc:async(name:string,args:any)=>{calls.push(`${name}:${args.p_state||''}`);if(name==='reserve_billing_checkout') return {error:reserveError?{}:null};if(args.p_state==='open')return {data:markError?null:1,error:markError?{}:null};return {data:1,error:null};}};
 const exports:any={};
 vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/billing-checkout-guard.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
 {exports,require:(name:string)=>{if(name==='node:crypto')return {randomUUID:()=> 'guard-id'};assert.equal(name,'./supabase');return {supabaseAdmin:()=>admin};},process:{env}});
 const run=()=>exports.runGuardedBillingCheckout({organizationId:'org',invoiceId:'invoice',gateway:'paynow',create:async()=>{creates++;if(createError)throw Error('timeout');return {url:'https://example.test'};}});
 reserveError=true;await assert.rejects(run,(e:any)=>e.status===409);assert.equal(creates,0);
 reserveError=false;calls=[];assert.equal((await run()).url,'https://example.test');assert.deepEqual(calls,['reserve_billing_checkout:','mark_billing_checkout:open']);
 createError=true;calls=[];await assert.rejects(run,(e:any)=>e.status===503);assert.deepEqual(calls,['reserve_billing_checkout:','mark_billing_checkout:unknown']);
 createError=false;markError=true;calls=[];await assert.rejects(run,(e:any)=>e.status===503);assert.deepEqual(calls,['reserve_billing_checkout:','mark_billing_checkout:open','mark_billing_checkout:unknown']);
 assert.equal(creates,3,'a failure must not retry the provider');
 console.log('Checkout guard fail-closed orchestration checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
