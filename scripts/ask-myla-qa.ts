import {RESOURCES} from '../src/lib/resources';
import {statusLabel} from '../src/lib/labels';
import {moduleEnabled} from '../src/lib/module-visibility';
import {MODULES,isExternal} from '../src/lib/catalog';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import * as ask from '../src/lib/ask-myla';
const config={modules:['estimating','finance','projects'],resources:['estimates','arInvoices','projects','tasks']};
assert.equal(ask.mylaResources('OWNER',config).length,4);
assert.equal(ask.mylaResources('unknown',config).length,0);
assert.equal(ask.mylaResources('OWNER',{...config,modules:[]}).length,0);
assert.ok(ask.mylaResources('VIEWER',config).includes('projects'));
for(const raw of [{resource:'notARegister',filter:'search',query:'pay'},{resource:'tasks',filter:'unpaid'},{resource:'arInvoices',filter:'sql'},{resource:'projects',filter:'search',query:'*'}])assert.throws(()=>ask.parseMylaPlan(raw));
assert.deepEqual(ask.parseMylaPlan({resource:null}),{resource:null,filter:'recent',query:''});
const overdue=ask.parseMylaPlan({resource:'arInvoices',filter:'overdue'});
assert.ok(ask.matchesMylaPlan({status:'ISSUED',dueDate:'2026-01-01'},overdue,'2026-11-18'));
for(const status of ['PAID','DRAFT','VOID'])assert.equal(ask.matchesMylaPlan({status,dueDate:'2026-01-01'},overdue,'2026-11-18'),false);
assert.equal(ask.matchesMylaPlan({status:'ISSUED',dueDate:'2026-11-18'},overdue,'2026-11-18'),false);
assert.equal(ask.mylaRecordLink('org','tasks','id?evil'),'/org/m/tasks?open=id%3Fevil');
let auth:any={role:'OWNER',config,orgId:'tenant-a',userId:'user',billing:{access:true,writable:false}};
let calls=0,queries=0;
const callsSeen:any[]=[];
const rows=[{id:'visible',title:'Visible task',status:'NOT_STARTED',data:{name:'Visible task'},project_id:'job-a'},{id:'hidden',title:'Hidden task',data:{name:'Hidden task'},project_id:'job-b'}];
const query:any={};for(const method of ['select','eq','is','ilike','order'])query[method]=(...args:any[])=>{callsSeen.push([method,...args]);return query;};query.limit=(n:number)=>{assert.equal(n,201);return query;};query.abortSignal=async()=>{queries++;return {data:rows,error:null};};
const modules:Record<string,any>={
 'next/server':{NextResponse:{json:(body:any,opts:any)=>Response.json(body,opts)}},
 '@/lib/myla-actions':{actionGuard:async()=>{},MylaActionError:class extends Error{}},
 '@/lib/auth':{apiAuth:async()=>auth},'@/lib/guard':{billingGuard:(a:any)=>a.billing?.access===false?Response.json({error:'locked'},{status:402}):null},
 '@/lib/supabase':{supabaseEnv:()=>({url:'https://backend.test',serviceKey:'test-server'}),recordsClient:async(org:string)=>(assert.equal(org,'tenant-a'),{from:(table:string)=>{assert.equal(table,'records');return query;}})},
 '@/lib/access':{buildScope:async()=>({kind:'staff'}),scopePortal:()=>null,rowAllowed:(_s:any,_r:any,row:any)=>row.projectId==='job-a'},
 '@/lib/myla-evidence':{mylaLinkedField:()=>null,mylaRecordSummary:()=>({when:'Due today',amount:'US$1'})},
 '@/lib/labels':{statusLabel},'@/lib/catalog':{isExternal},'@/lib/module-visibility':{moduleEnabled},
 '@/lib/myla-count':{countMylaRecords:async(_sb:any,org:string,resource:string)=>{assert.equal(org,'tenant-a');assert.equal(resource,'clients');return {complete:true,count:501};}},
 '@/lib/ask-myla':ask
};
const load=(path:string,extra:Record<string,any>)=>{const code=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,out:any={};new Function('require','exports',code)((name:string)=>{const found=extra[name];assert.ok(found,name);return found;},out);return out;};
modules['@/lib/myla-lookup']=load('src/lib/myla-lookup.ts',{'./access':modules['@/lib/access'],'./myla-evidence':modules['@/lib/myla-evidence'],'./ask-myla':ask,'./labels':{statusLabel}});
// Chat storage is mocked here; scripts/myla-chats-qa.ts covers its rules.
const CHAT='44444444-4444-4444-8444-444444444444';let turns:any[]=[],history:any[]=[],sent:any=null;
modules['@/lib/myla-chats']={CHAT_ID:/^[0-9a-f-]{36}$/,earlierTurns:async(_a:any,id:string)=>(assert.equal(id,CHAT),history),saveTurn:async(_a:any,chat:any,question:string,answer:any)=>{turns.push({chat,question,answer});return {chatId:CHAT,turnId:'turn',title:question};}};
const source=ts.transpileModule(readFileSync('src/app/api/[org]/ai/ask/route.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
class MylaServiceError extends Error{constructor(public body:any,public status:number){super(body.error);}}
// The conversation itself is covered by scripts/myla-agent-qa.ts.
modules['@/lib/myla-agent']={MylaServiceError,converse:async(x:any)=>{calls++;sent=x;x.step('Reading your question');if(failure)throw new MylaServiceError({error:'limit',code:'MYLA_LIMIT'},429);return {chat:true,answer:'Two jobs are late.',checkedAt:'now',records:[],links:[],basis:{registers:['projects'],role:'OWNER',entity:null,projects:null}};}};
const api:any={};let failure=false;new Function('require','exports',source)((name:string)=>{assert.ok(modules[name],name);return modules[name];},api);
async function post(body:any={question:'Show my recent tasks',consent:true}){return api.POST(new Request('https://app.test',{method:'POST',body:JSON.stringify(body)}),{params:Promise.resolve({org:'workspace'})}) as Promise<Response>;}
async function main(){
 auth=null;assert.equal((await post()).status,401);assert.equal(calls,0);
 auth={role:'OWNER',config,orgId:'tenant-a',userId:'user',billing:{access:true,writable:false}};
 assert.equal((await post({question:'Show tasks',consent:false})).status,400);assert.equal(calls,0);
 auth.temporaryPassword=true;assert.equal((await post()).status,403);auth.temporaryPassword=false;
 const response=await post();assert.equal(response.status,200);const answer=await response.json();assert.equal(answer.records.length,1);assert.equal(answer.records[0].id,'visible');assert.match(answer.records[0].href,/workspace\/m\/tasks\?open=visible/);assert.match(answer.note,/^Checked all the tasks you have access to$/);assert.ok(callsSeen.some(c=>c[0]==='eq'&&c[1]==='organization_id'&&c[2]==='tenant-a'));
 auth.config={...config,resources:['tasks']};const denied=await (await post({question:'Show my recent jobs',consent:true})).json();assert.equal(denied.records.length,0);assert.equal(queries,1);
 auth.config=config;
 const before=calls;
 const direct=await (await post({question:'Show my recent jobs',consent:true})).json();
 assert.equal(calls,before);assert.equal(direct.records.length,1);assert.equal(direct.records[0].id,'visible');
 auth.config={...config,resources:['tasks']};const beforeQueries=queries;
 assert.equal((await (await post({question:'Show my recent jobs',consent:true})).json()).records.length,0);
 assert.equal(queries,beforeQueries);assert.equal(calls,before);
 for(const q of ['Which invoices are overdue?','Show overdue tasks','Which quotations are awaiting a decision?','Show my recent jobs'])assert.ok(ask.builtInMylaPlan(q));
 for(const q of ['show overdue tasks assigned to Bob','show my recent jobs last month','toString'])assert.equal(ask.builtInMylaPlan(q),null);
 assert.equal(ask.mylaServiceFailure(401).code,'MYLA_CONNECTION');
 assert.equal(ask.mylaServiceFailure(503).code,'MYLA_SETUP');
 assert.equal(ask.mylaServiceFailure(429).code,'MYLA_LIMIT');
 assert.equal(ask.mylaServiceFailure(502).code,'MYLA_SERVICE');
 assert.equal(ask.mylaServiceFailure(400,{error:'Invalid workspace'}).code,'MYLA_WORKSPACE');
 assert.equal(ask.mylaServiceFailure(503,{error:'AI usage controls are not ready.'}).code,'MYLA_USAGE_SETUP');
 assert.equal(ask.mylaServiceFailure(502,{error:'AI provider is unavailable.'}).code,'MYLA_GENERATION');
 assert.equal(ask.mylaServiceFailure(502,{code:'MYLA_PROVIDER_LIMIT'}).code,'MYLA_PROVIDER_LIMIT');
 assert.equal(ask.mylaServiceFailure(502,{code:'untrusted-secret'}).code,'MYLA_SERVICE');
 assert.doesNotMatch(ask.mylaServiceFailure(502,{error:'secret-private-body'}).error,/secret-private-body/);
 auth.config={modules:['crm'],resources:['clients']};
 const beforeCount=calls;
 const clients=await (await post({question:'HOW MANY CLIENTS DO WE HAVE',consent:true})).json();
 assert.match(clients.answer,/501 clients/);assert.equal(calls,beforeCount);assert.equal(clients.register.href,'/workspace/m/clients');
 auth.config={modules:[],resources:['clients']};assert.equal((await post({question:'HOW MANY CLIENTS DO WE HAVE',consent:true})).status,403);
 auth.config=config;
 assert.equal(ask.builtInMylaPlan('how many clients do we have in Harare'),null);
 assert.equal(ask.builtInMylaPlan('how many active clients do we have'),null);
 assert.throws(()=>ask.parseMylaPlan({resource:'clients',filter:'count',query:'Harare'}));
 assert.throws(()=>ask.parseMylaPlan({resource:'clients',filter:'unpaid',query:''}));
 // Actual route exercised for every catalogue register with mocked storage.
 auth.config={modules:MODULES.map(m=>m.id),resources:RESOURCES.map(r=>r.id)};
 for(const resource of ask.mylaResources('OWNER',auth.config)){
  const result=await (await post({question:`Show my recent ${RESOURCES.find(r=>r.id===resource)!.label}`,consent:true})).json();
  assert.equal(result.records.length,1,resource);assert.equal(result.records[0].id,'visible');assert.equal(result.records[0].amount,'US$1');
  assert.ok(callsSeen.some(c=>c[0]==='eq'&&c[1]==='resource'&&c[2]===resource));
 }
 // Everything but a suggested search is a conversation, with this chat's earlier turns.
 assert.equal(turns.length,0);auth.config=config;const asked=queries;
 const free=await (await post({question:'Which jobs are late, and why?',consent:true})).json();assert.equal(free.answer,'Two jobs are late.');assert.equal(free.basis,undefined);assert.equal(queries,asked);assert.deepEqual(sent.past,[]);assert.equal(turns.length,0);
 const kept=await (await post({question:'Show my recent tasks',consent:true,chat:null})).json();
 assert.equal(kept.saved.chatId,CHAT);assert.equal(turns.length,1);assert.equal(turns[0].chat,null);assert.deepEqual([kept.resource,kept.filter],['tasks','recent']);
 history=[{question:'Show my recent tasks',answer:'Your newest tasks'}];
 await post({question:'hi',consent:true,chat:CHAT});assert.deepEqual(sent.past,history);assert.equal(sent.allowed.length,4);assert.equal(turns[1].chat,CHAT);assert.deepEqual(turns[1].answer.basis.registers,['projects']);
 failure=true;const limit=await post({question:'hello there',consent:true,chat:CHAT});assert.equal(limit.status,429);assert.equal((await limit.json()).code,'MYLA_LIMIT');assert.equal(turns.length,2);failure=false;
 assert.equal((await post({question:' ',consent:true})).status,400);
 assert.equal((await post({question:'Show my recent tasks',consent:true,chat:'../other'})).status,400);
 // Progress: each step arrives before the answer, and counts only visible records.
 const stream=await api.POST(new Request('https://app.test',{method:'POST',headers:{accept:'application/x-ndjson'},body:JSON.stringify({question:'Show my recent tasks',consent:true})}),{params:Promise.resolve({org:'workspace'})}) as Response;
 const events=(await stream.text()).trim().split('\n').map(x=>JSON.parse(x));
 assert.deepEqual(events.slice(0,-1).map(e=>e.step),['Searching tasks','Checking 1 record']);assert.equal(events.at(-1).answer.records.length,1);assert.deepEqual(events.at(-1).answer.steps,events.slice(0,-1).map(e=>e.step));
 // A stopped question is not saved.
 const before2=turns.length,halted=await api.POST(new Request('https://app.test',{method:'POST',headers:{accept:'application/x-ndjson'},body:JSON.stringify({question:'Show my recent tasks',consent:true,chat:null})}),{params:Promise.resolve({org:'workspace'})}) as Response;
 await halted.body!.cancel();await new Promise(r=>setTimeout(r,50));assert.equal(turns.length,before2);
 for(const [r,f] of [['arInvoices','overdue'],['estimates','awaiting'],['tasks','recent'],['clients','count']])for(const q of ask.mylaFollowUps(r,f))assert.ok(ask.builtInMylaPlan(q),q);
 auth.billing.access=false;assert.equal((await post()).status,402);
 console.log('Ask Myla QA passed: read permissions, disabled modules, consent, billing, temporary password, tenant filter, row scope, safe links, constrained plans and read-only responses. No live records or provider calls.');
}
main().catch(e=>{console.error(e);process.exit(1);});
