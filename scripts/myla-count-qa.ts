import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const code=ts.transpileModule(readFileSync('src/lib/myla-count.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const api:any={};new Function('require','exports',code)((id:string)=>{assert.equal(id,'./access');return {rowAllowed:(_s:any,_r:any,row:any)=>row.allowed===true};},api);
let dataset:any[]=[],fail=false,calls=0;
const db={from:(table:string)=>{
 assert.equal(table,'records');let cursor='';const filters:Record<string,any>={};
 const q:any={select:()=>q,eq:(k:string,v:any)=>{filters[k]=v;return q;},is:(k:string,v:any)=>{assert.equal(k,'deleted_at');assert.equal(v,null);return q;},order:(k:string)=>{assert.equal(k,'id');return q;},limit:(n:number)=>{assert.equal(n,500);return q;},gt:(k:string,v:string)=>{assert.equal(k,'id');cursor=v;return q;},abortSignal:async()=>{
  calls++;assert.equal(filters.organization_id,'tenant-a');assert.equal(filters.resource,'clients');
  return fail?{data:null,error:{message:'private'}}:{data:dataset.filter(r=>r.id>cursor&&r.tenant===filters.organization_id&&!r.deleted).slice(0,500),error:null};
 }};return q;
}};
async function main(){
 const count=()=>api.countMylaRecords(db,'tenant-a','clients',{});
 assert.deepEqual(await count(),{complete:true,count:0});
 dataset=Array.from({length:1201},(_,i)=>({id:String(i).padStart(6,'0'),tenant:'tenant-a',data:{allowed:i%2===0}}));calls=0;
 assert.deepEqual(await count(),{complete:true,count:601});assert.equal(calls,3);
 dataset.push({id:'foreign',tenant:'tenant-b',data:{allowed:true}},{id:'deleted',tenant:'tenant-a',deleted:true,data:{allowed:true}});
 assert.deepEqual(await count(),{complete:true,count:601});
 fail=true;await assert.rejects(count,/Count unavailable/);fail=false;
 dataset=Array.from({length:10001},(_,i)=>({id:String(i).padStart(6,'0'),tenant:'tenant-a',data:{allowed:true}}));
 assert.deepEqual(await count(),{complete:false});
 console.log('PASS: count helper paginates >200 and >1000 rows, applies tenant/deletion filters and explicit scope, handles zero, errors and scan cap without claiming a partial total. Mocked storage, not live RLS.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
