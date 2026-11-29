import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {RESOURCES} from '../src/lib/resources';
import {MODULES} from '../src/lib/catalog';
import * as conversation from '../src/lib/myla-conversation';
import {mylaServiceFailure} from '../src/lib/ask-myla';
class MylaActionError extends Error{constructor(message:string,public status=403){super(message);}}
let auth:any={orgId:'tenant-a',userId:'owner',config:{modules:MODULES.map(m=>m.id),resources:RESOURCES.map(r=>r.id)}},denied=false,searches=0,calls=0,providerStatus=200;
let suggestion:any={targetQuery:'Eastern Roofing',changes:[{field:'phone',value:'+263771234567',evidence:'+263771234567'}],questions:[]};
const mods:any={'next/server':{NextResponse:{json:(b:any,o:any)=>Response.json(b,o)}},'@/lib/auth':{apiAuth:async()=>auth},'@/lib/supabase':{supabaseEnv:()=>({url:'https://synthetic.test',serviceKey:'synthetic'}),supabase:async()=>({})},'@/lib/resources':{RESOURCES},'@/lib/access':{buildScope:async()=>({})},'@/lib/myla-actions':{MylaActionError,actionGuard:async()=>{if(denied)throw new MylaActionError('Denied');}},'@/lib/myla-conversation':conversation,'@/lib/ask-myla':{mylaServiceFailure},'@/lib/myla-targets':{resolveMylaTargets:async(_s:any,org:string,r:string,q:string)=>{assert.equal(org,'tenant-a');assert.equal(r,'clients');assert.equal(q,'Eastern Roofing');searches++;return {candidates:[{id:'one'},{id:'two'}],complete:true};}}};
const source=ts.transpileModule(readFileSync('src/app/api/[org]/ai/actions/draft/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const api:any={};new Function('require','exports','fetch',source)((id:string)=>{assert.ok(mods[id],id);return mods[id];},api,async(_url:any,init:any)=>{
 calls++;const b=JSON.parse(init.body);assert.equal(b.task,'action-draft');assert.equal(b.action.resource,'clients');assert.ok(b.action.fields.some((f:any)=>f.key==='phone'));assert.equal(b.records,undefined);assert.equal(b.action.targetId,undefined);assert.deepEqual(b.rates,[]);
 return Response.json(providerStatus===200?{suggestion}:{error:'AI provider is unavailable.',code:'MYLA_PROVIDER_ROUTING'},{status:providerStatus});
});
const post=(overrides={})=>api.POST(new Request('http://qa.invalid',{method:'POST',body:JSON.stringify({question:"Update Eastern Roofing's phone to +263771234567",consent:true,operation:'update',resource:'clients',...overrides})}),{params:Promise.resolve({org:'tenant'})});
async function main(){
 denied=true;assert.equal((await post()).status,403);assert.equal(calls,0);denied=false;
 assert.equal((await post({consent:false})).status,400);assert.equal(calls,0);
 const res=await post();assert.equal(res.status,200);const answer=await res.json();assert.equal(answer.draft.candidates.length,2);assert.equal(answer.draft.values.phone,'+263771234567');assert.equal(searches,1);
 suggestion={...suggestion,changes:[{field:'phone',value:'invented',evidence:'+263771234567'}]};assert.equal((await post()).status,422);assert.equal(searches,1);
 providerStatus=502;assert.equal((await post()).status,502);assert.equal(searches,1);
 console.log('PASS actual conversation-draft route with mocked auth/provider/reads: permission/consent gates precede calls, schema-only provider context, grounded values, duplicate results, fabricated value rejection and upstream failure.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
