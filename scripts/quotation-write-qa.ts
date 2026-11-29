import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import {getResource} from '../src/lib/resources';
const require=createRequire(import.meta.url);
let stored:any, writes=0, dbFailure:any=null;
const db={rpc:async()=>({data:'EST-QA',error:null}),from:()=>{
 let patch:any=null;const filters:Record<string,any>={};
 const q:any={select:()=>q,eq:(key:string,value:any)=>{filters[key]=value;return q;},is:()=>q,update:(value:any)=>{patch=value;return q;},maybeSingle:async()=>{
  if(filters.organization_id!==stored.organization_id||filters.id!==stored.id||filters.resource!==stored.resource)return {data:null,error:null};
  if(patch){
   if(dbFailure)return {data:null,error:dbFailure};
   if(filters.updated_at!==stored.updated_at)return {data:null,error:null};
   writes++;stored={...stored,...structuredClone(patch)};
  }
  return {data:structuredClone(stored),error:null};
 }};return q;
}};
const mocks:Record<string,any>={
 './supabase':{supabase:async()=>db,dbError:(error:any)=>{throw error;},unwrap:(value:any)=>value},
 './fetch':{}, './access':{}, './billing-limits':{projectLimitMessage:async()=>null},
};
const code=ts.transpileModule(readFileSync('src/lib/records.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
const exports:any={};vm.runInThisContext(`(function(exports,require){${code}\n})`)(exports,(id:string)=>mocks[id]??require(id.startsWith('.')?resolve('src/lib',id):id));
const def=getResource('estimates')!;
async function main(){
 stored={id:'qa',organization_id:'org-a',resource:'estimates',status:'DRAFT',updated_at:'v1',number:'EST-QA',data:{name:'Roof',scope:'Repair',total:200}};
 const update=(patch:any,org='org-a')=>exports.updateRecord(org,'owner','QA',def,'qa',patch);
 let result=await update({status:'SUBMITTED'});assert.equal(result.ok,false);assert.ok(result.errors.submittedDate);assert.equal(writes,0);
 result=await update({status:'SUBMITTED',submittedDate:'2026-11-29',validUntil:'2026-12-13',submissionReviewed:true});assert.equal(result.ok,true);assert.equal(writes,1);assert.equal(result.row.status,'SUBMITTED');
 // Model a legacy record where indexed status is authoritative but JSON is stale.
 stored.data.status='DRAFT';result=await update({name:'Reviewed roof'});assert.equal(result.ok,true);assert.equal(result.row.status,'SUBMITTED');assert.equal(stored.data.status,'SUBMITTED');
 result=await update({submittedDate:null});assert.equal(result.ok,false);assert.equal(stored.data.submittedDate,'2026-11-29');
 result=await update({name:'Foreign'},'org-b');assert.equal(result.ok,false);assert.equal(stored.data.name,'Reviewed roof');
 dbFailure={code:'23514',message:'Quotation review required.'};result=await update({name:'Blocked'});assert.equal(result.ok,false);assert.equal(result.status,422);assert.equal(result.errors._,dbFailure.message);
 console.log('PASS: actual updateRecord service, mocked storage — direct submission rejected/accepted, authoritative status preserved on PATCH, invalid edit rejected, org filter and database constraint response. Not authenticated HTTP or RLS testing.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
