import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {canManageCompany,validateCompanyAction} from '../src/lib/company-controls-policy';
import {companyRows,companyFiles,COMPANY_EXPORT_TABLES} from '../src/lib/company-data';
async function main(){
 for(const role of ['OWNER','ADMIN'])assert.ok(canManageCompany(role));
 for(const role of ['VIEWER','FINANCE_MANAGER','CLIENT_EXTERNAL','owner',null])assert.ok(!canManageCompany(role));
 for(const action of ['deactivate','reactivate','delete'])assert.deepEqual(validateCompanyAction({action,confirmation:'a'},'a'),{action});
 for(const body of [null,[],{}, {action:'delete',confirmation:'b'},{action:'delete',confirmation:'a',userId:'forged'}])assert.ok('error' in validateCompanyAction(body,'a'));
 let rowQueries=0;
 const database:any={from:(table:string)=>{let after='';const query:any={select:()=>query,eq:(key:string,value:string)=>{assert.equal(key,'organization_id');assert.equal(value,'company-a');return query;},order:()=>query,limit:()=>query,gt:(_key:string,value:string)=>{after=value;return query;},then:(resolve:any)=>{rowQueries++;resolve({data:table==='records'?(after?[{id:'251'}]:Array.from({length:250},(_,i)=>({id:String(i+1)}))):[],error:null});}};return query;}};
 const rows=[];for await(const row of companyRows(database,'company-a'))rows.push(row);
 assert.equal(rows.length,251);assert.equal(rowQueries,COMPANY_EXPORT_TABLES.length+1);
 const storage:any={storage:{from:()=>({list:async(path:string,opts:any)=>({data:path==='company-a'?[{name:'folder',id:null}]:[{name:'file',id:'object-id'}],error:null})})}};
 const paths=[];for await(const path of companyFiles(storage,'bucket','company-a'))paths.push(path);assert.deepEqual(paths,['company-a/folder/file']);
 let signedIn=true,authorized=true,state='active',removed=false,finishCalls=0,storageFailure=false,hasFiles=true;
 const sb={auth:{getUser:async()=>({data:{user:signedIn?{id:'user',app_metadata:{}}:null}})},rpc:async(_name:string,args:any)=>{
  if(!authorized)return {error:{code:'42501'}};
  if(args.p_action==='finish_delete'){finishCalls++;return {data:{deleted:true}};}
  if(args.p_action==='delete')state='deleting';
  if(args.p_action==='deactivate')state='deactivated';
  return {data:{id:'company-a',slug:'a',state}};
 }};
 const exports:any={};
 const mocks:Record<string,any>={
  'next/server':{NextResponse:{json:(data:any,init:any)=>new Response(JSON.stringify(data),init)}},
  '@/lib/supabase':{supabase:async()=>sb,supabaseAdmin:()=>({storage:{from:()=>({remove:async(paths:string[])=>{assert.equal(JSON.stringify(paths),JSON.stringify(['company-a/file']));removed=!storageFailure;return {error:storageFailure?{}:null};}})}})},
  '@/lib/company-controls-policy':{validateCompanyAction},
  '@/lib/company-data':{COMPANY_EXPORT_TABLES,companyRows:async function*(){},companyFiles:async function*(){if(hasFiles)yield 'company-a/file';}},
  '@/lib/files':{storageBucket:()=> 'buildops-documents'},
 };
 const source=readFileSync('src/app/api/company/[org]/route.ts','utf8');
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(js,{exports,require:(id:string)=>{assert.ok(id in mocks,id);return mocks[id];},Response,URL,TextEncoder,ReadableStream,Buffer});
 const post=(body:any,origin='https://myla.test')=>exports.POST(new Request('https://myla.test/api/company/a',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify(body)}),{params:Promise.resolve({org:'a'})});
 const deletion={action:'delete',confirmation:'a'};
 assert.equal((await post(deletion,'https://attacker.test')).status,403);
 signedIn=false;assert.equal((await post(deletion)).status,401);signedIn=true;
 authorized=false;assert.equal((await post(deletion)).status,403);authorized=true;
 assert.equal((await post({...deletion,organizationId:'company-b'})).status,422);
 storageFailure=true;assert.equal((await post(deletion)).status,503);assert.equal(finishCalls,0);assert.equal(removed,false);
 storageFailure=false;const batch=await post(deletion);assert.equal((await batch.json()).pending,true);assert.equal(finishCalls,0);
 hasFiles=false;assert.equal((await (await post(deletion)).json()).deleted,true);assert.equal(finishCalls,1);
 console.log('PASS company controls policy, pagination/scoping and mocked actual API: auth, CSRF, role denial, forged scope, file-cleanup failure and retry/finalize ordering.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
