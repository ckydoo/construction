import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as arithmetic from '../src/lib/receipt-allocation';
import * as validation from '../src/lib/receipt-form-validation';
import {readAllPages,readAllPagesResult} from '../src/lib/read-all-pages';
import {round2} from '../src/lib/round';
function load(path:string,mocks:Record<string,any>){const exports:any={};vm.runInNewContext(ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:(name:string)=>{assert.ok(name in mocks,name);return mocks[name];},console});return exports;}
async function main(){
 let replay=false,otherActor=false,failRead=false,rpcError=false,denied=false,invoiceStatus='PAID',paid=5,rpcCalls=0;
 const admin={from:(table:string)=>{const filters:Record<string,any>={};const q:any={select:()=>q,eq:(k:string,v:any)=>{filters[k]=v;return q;},maybeSingle:async()=>{assert.equal(filters.organization_id,'org-a');assert.equal(filters.request_id,'11000000-0000-4000-8000-000000000001');return {data:replay?{receipt_id:'receipt',...(table==='receipt_creation_requests'?{actor_id:otherActor?'other':'actor'}:{created_by:otherActor?'other':'actor'})}:null,error:failRead?new Error('Read failed'):null};}};return q;},rpc:async()=>{rpcCalls++;return rpcError?{error:new Error('Payload mismatch')}:{data:{replayed:true}};}};
 const replayModule=load('src/lib/receipt-replay.ts',{'./supabase':{supabaseAdmin:()=>admin}});
 const mocks:any={
  '@/lib/read-all-pages':{readAllPagesResult},'@/lib/receipt-replay':replayModule,'@/lib/receipt-form-validation':validation,'next/server':{NextResponse:{json:(body:any,o:any)=>({body,status:o?.status||200})}},
  '@/lib/auth':{apiAuth:async()=>({orgId:'org-a',userId:'actor',config:{},role:'OWNER'})},
  '@/lib/guard':{billingGuard:()=>null,readGuard:()=>null,writeGuard:()=>denied?{status:403}:null,capabilityGuard:()=>null},
  '@/lib/billing':{billingMode:()=> 'live'},'@/lib/access':{buildScope:async()=>({kind:'scope'})},
  '@/lib/records':{getRecord:async(org:string,resource:string,_id:string,scope:any)=>{assert.equal(org,'org-a');assert.equal(scope.kind,'scope');return resource==='arInvoices'?{status:invoiceStatus,clientId:'client',currency:'USD',total:5,amountPaid:paid}:{id:'receipt',status:'CLEARED',direction:'RECEIPT',amount:5,clientId:'client',currency:'USD'};}},
  '@/lib/supabase':{hasServiceKey:()=>true,supabaseAdmin:()=>admin},'@/lib/receipt-allocation':arithmetic
 };
 const create=load('src/app/api/[org]/receipts/route.ts',mocks).POST;
 const allocate=load('src/app/api/[org]/receipts/[id]/allocations/route.ts',mocks).POST;
 const body={requestId:'11000000-0000-4000-8000-000000000001',receipt:{name:'Test',clientId:'client',currency:'USD',method:'Cash',paymentDate:'2026-11-18',amount:'5.00'},action:'allocate',allocations:[{invoiceId:'invoice',amount:'5.00'}]};
 for(const endpoint of [create,allocate]){
  const call=()=>endpoint({json:async()=>body},{params:Promise.resolve({org:'company-a',id:'receipt'})});
  replay=false;rpcCalls=0;let result=await call();assert.equal(result.status,422);assert.equal(rpcCalls,0);
  replay=true;result=await call();assert.equal(result.status,200);assert.equal(rpcCalls,1);
  otherActor=true;result=await call();assert.equal(result.status,422);assert.equal(rpcCalls,1);otherActor=false;
  rpcError=true;result=await call();assert.equal(result.status,409);rpcError=false;
  denied=true;rpcCalls=0;result=await call();assert.equal(result.status,403);assert.equal(rpcCalls,0);denied=false;
  failRead=true;await assert.rejects(call);failRead=false;
  replay=false;invoiceStatus='ISSUED';paid=0;result=await call();assert.equal(result.status,200);invoiceStatus='PAID';paid=5;
 }
 let pages=0;const rows=await readAllPages(()=>({order(){return this;},range:async(start:number)=>{pages++;return {data:Array.from({length:start===0?500:1},(_,i)=>({id:start+i})),error:null};}}));assert.equal(rows.length,501);assert.equal(pages,2);
 await assert.rejects(()=>readAllPages(()=>({order(){return this;},range:async()=>({data:null,error:new Error('Unavailable')})})),/Unavailable/);
 const attribution=load('src/lib/receipt-attribution.ts',{'./round':{round2},'./read-all-pages':{readAllPages},'@/lib/supabase':{hasServiceKey:()=>true,supabaseAdmin:()=>({from:()=>({select(){return this;},eq(){return this;},is(){return this;},order(){return this;},range:async()=>({data:null,error:new Error('Ledger down')})})})}});
 await assert.rejects(()=>attribution.allocatedReceiptsForInvoices('org-a'),/Ledger down/);
 console.log('PASS actual mocked receipt create/allocation handlers: committed replay reaches RPC, new paid requests/other actors denied, mismatched payload rejected by RPC, permissions enforced, lookup failure fails closed, new unpaid request reaches RPC. Pagination and ledger-error propagation PASS. No live transactions.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
