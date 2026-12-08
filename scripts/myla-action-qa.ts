import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {RESOURCES} from '../src/lib/resources';
class MylaActionError extends Error{constructor(message:string,public status=400){super(message);}}
const id='11111111-1111-4111-8111-111111111111';
let actor:any={orgId:'org',userId:'owner',name:'Owner',config:{limits:{}}},proposal:any,writes=0,stale=false,denied=false,throws=false;
const admin={from:()=>{
 const filters:any={};let patch:any;
 const q:any={select:()=>q,update:(v:any)=>{patch=v;return q;},eq:(k:string,v:any)=>{filters[k]=v;return q;},gt:()=>q,maybeSingle:async()=>{
  const matches=proposal&&Object.entries(filters).every(([k,v])=>proposal[k]===v);
  if(!matches)return {data:null,error:null};
  if(patch)proposal={...proposal,...patch};
  return {data:structuredClone(proposal),error:null};
 }};q.then=(resolve:any,reject:any)=>q.maybeSingle().then(resolve,reject);return q;
}};
const modules:any={
 '@/lib/access':{buildScope:async()=>({})},'@/lib/ask-myla':{mylaRecordLink:(_o:string,_r:string,id:string)=>`/source/${id}`},
 'next/server':{NextResponse:{json:(body:any,opts:any)=>Response.json(body,opts)}},
 '@/lib/auth':{apiAuth:async()=>actor},'@/lib/supabase':{supabaseAdmin:()=>admin},'@/lib/resources':{RESOURCES},
 '@/lib/myla-actions':{MylaActionError,actionGuard:async()=>{if(denied)throw new MylaActionError('Denied',403);},prepareMylaAction:async()=>{if(stale)throw new MylaActionError('Stale',409);}},
 '@/lib/records':{getRecord:async()=>({id:'target',title:'QA'}),logActivity:async()=>{},createRecord:async(...args:any[])=>{writes++;assert.equal(args[7],id);if(throws)throw Error('unknown');return {ok:true};},updateRecord:async(...args:any[])=>{writes++;assert.equal(args[6].expectedUpdatedAt,'version1');return {ok:true};},deleteRecord:async(...args:any[])=>{writes++;assert.equal(args[5],'version1');return {ok:true};}}
};
const code=ts.transpileModule(readFileSync('src/app/api/[org]/ai/actions/[id]/route.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const api:any={};new Function('require','exports',code)((name:string)=>{assert.ok(modules[name],name);return modules[name];},api);
function reset(operation='create'){writes=0;stale=false;denied=false;throws=false;actor={orgId:'org',userId:'owner',name:'Owner',config:{limits:{}}};proposal={id,organization_id:'org',requester_id:'owner',state:'pending',resource:'clients',operation,target_id:'target',payload:{name:'QA client'},expected_updated_at:'version1',expires_at:new Date(Date.now()+600000).toISOString()};}
const post=(body:any)=>api.POST(new Request('http://qa.invalid',{method:'POST',body:JSON.stringify(body)}),{params:Promise.resolve({org:'org',id})});
async function main(){
 reset();assert.equal((await post({})).status,400);assert.equal(writes,0);
 reset();actor=null;assert.equal((await post({approve:true})).status,401);
 for(const change of [{orgId:'other'},{userId:'other'}]){reset();Object.assign(actor,change);assert.equal((await post({approve:true})).status,404);assert.equal(writes,0);}
 reset();denied=true;assert.equal((await post({approve:true})).status,403);assert.equal(writes,0);
 reset();stale=true;assert.equal((await post({approve:true})).status,409);assert.equal(writes,0);
 reset();proposal.expires_at='2000-01-01';assert.equal((await post({approve:true})).status,409);assert.equal(writes,0);
 reset();assert.equal((await post({cancel:true})).status,200);assert.equal(proposal.state,'cancelled');assert.equal((await post({approve:true})).status,409);assert.equal(writes,0);
 for(const op of ['create','update','delete']){reset(op);const results=await Promise.all([post({approve:true}),post({approve:true})]);assert.equal(writes,1);assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.equal(proposal.state,'succeeded');}
 reset();throws=true;assert.equal((await post({approve:true})).status,503);assert.equal(proposal.state,'unknown');assert.equal((await post({approve:true})).status,409);assert.equal(writes,1);
 const beforeRecovery=writes;const recovery=await api.GET(new Request('http://qa.invalid'),{params:Promise.resolve({org:'org',id})});const recovered=await recovery.json();assert.equal(recovered.state,'unknown');assert.match(recovered.warning,/not confirmed/);assert.equal(writes,beforeRecovery);
 actor.userId='other';assert.equal((await api.GET(new Request('http://qa.invalid'),{params:Promise.resolve({org:'org',id})})).status,404);
 console.log('PASS actual approval endpoint with mocked storage: requester/tenant binding, explicit approval, permission/stale/expiry checks, cancel, duplicate concurrency, all CRUD dispatch and unknown-outcome no-retry. Not live RLS evidence.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
