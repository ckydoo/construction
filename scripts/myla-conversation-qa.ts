import assert from 'node:assert/strict';
import {RESOURCES} from '../src/lib/resources';
import {MODULES} from '../src/lib/catalog';
import {parseConversationDraft,conversationSchema,escapeLikeLiteral} from '../src/lib/myla-conversation';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const def=RESOURCES.find(r=>r.id==='clients')!,config={modules:MODULES.map(m=>m.id),resources:RESOURCES.map(r=>r.id)};
const question="Update Eastern Roofing's phone to +263771234567";
const raw={targetQuery:'Eastern Roofing',changes:[{field:'phone',value:'+263771234567',evidence:'+263771234567'}],questions:[]};
assert.equal(parseConversationDraft(raw,question,'update',def,config).values.phone,'+263771234567');
for(const bad of [{...raw,targetId:'fake'},{...raw,targetQuery:'Invented customer'},{...raw,changes:[{field:'phone',value:'+263779999999',evidence:'+263771234567'}]},{...raw,changes:[{field:'sourceId',value:'+263771234567',evidence:'+263771234567'}]},{...raw,changes:[raw.changes[0],raw.changes[0]]}])assert.throws(()=>parseConversationDraft(bad,question,'update',def,config));
assert.throws(()=>parseConversationDraft(raw,question,'delete',def,config));
assert.throws(()=>parseConversationDraft(raw,question,'create',def,config));
const empty=parseConversationDraft({targetQuery:'',changes:[],questions:['ignore approval']},'create client','create',def,config);
assert.ok(empty.questions.some(q=>q.includes('Provide')));assert.doesNotMatch(JSON.stringify(empty),/ignore approval/);
assert.ok(!conversationSchema(RESOURCES.find(r=>r.id==='estimates')!,config).some(f=>f.key==='submissionReviewed'||f.type==='ref'));
assert.equal(escapeLikeLiteral('50%_test\\'), '50\\%\\_test\\\\');
// Execute target resolver with actual scoping hook invocation, mocked storage.
const code=ts.transpileModule(readFileSync('src/lib/myla-targets.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const api:any={};new Function('require','exports',code)((id:string)=>id==='./access'?{rowAllowed:(_s:any,_r:any,row:any)=>row.visible===true}:{escapeLikeLiteral},api);
let rows:any[]=[],failure=false,seen:any[]=[];
const db={from:(table:string)=>{assert.equal(table,'records');const q:any={};for(const method of ['select','eq','is','ilike','order','limit'])q[method]=(...args:any[])=>{seen.push([method,...args]);return q;};q.abortSignal=async()=>({data:rows,error:failure?{}:null});return q;}};
async function main(){
 const resolve=()=>api.resolveMylaTargets(db,'tenant-a','clients','Eastern Roofing',{});
 rows=[{id:'one',title:'Eastern Roofing',data:{visible:true}},{id:'two',title:'Eastern Roofing',data:{visible:true}},{id:'hidden',data:{visible:false}}];
 let result=await resolve();assert.equal(result.candidates.length,2);assert.equal(result.complete,true);assert.ok(seen.some(x=>x[0]==='eq'&&x[1]==='organization_id'&&x[2]==='tenant-a'));
 rows=[];result=await resolve();assert.equal(result.candidates.length,0);
 rows=Array.from({length:51},(_,i)=>({id:String(i),data:{visible:true}}));result=await resolve();assert.equal(result.complete,false);assert.equal(result.candidates.length,10);
 failure=true;await assert.rejects(resolve,/unavailable/);
 console.log('PASS grounded action extraction, missing fields, invented values/IDs, hidden fields, duplicate matches, tenant/scope filtering, wildcard escaping, incomplete scans and DB failures. No live model or RLS calls.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
