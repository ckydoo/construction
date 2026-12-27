/* The conversational assistant with made-up records and a scripted AI model:
 * exact figures, access rules, withheld fields, grounded changes and safe text. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';
import {MODULES} from '../src/lib/catalog';
import {RESOURCES} from '../src/lib/resources';
import {mylaResources} from '../src/lib/ask-myla';
const need=createRequire(join(process.cwd(),'scripts/myla-agent-qa.ts'));
class MylaActionError extends Error{constructor(m:string,public status=400){super(m);}}
let data:Record<string,any[]>={},scope:any,denied='',jobs:any;
const mocks:Record<string,any>={
 './access':{buildScope:async()=>scope,rowsForScoped:async(_a:any,_s:any,r:string)=>data[r]||[]},
 './myla-actions':{MylaActionError,actionGuard:async(_a:any,_r:string,op:string)=>{if(op===denied)throw new MylaActionError('Not allowed',403);}},
 './job-profitability':{loadJobProfitability:async()=>jobs},
 './supabase':{supabaseEnv:()=>({url:'https://backend.test',serviceKey:'key'})},
};
let model:(b:any)=>any,sent:any[]=[];
const provider=async(_url:any,init:any)=>{const b=JSON.parse(init.body);sent.push(b);const out=model(b);return out instanceof Response?out:Response.json({backup:!!b.backup,message:out});};
function load(file:string,jsx=false):any{
 const code=ts.transpileModule(readFileSync(`src/${file}`,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,...(jsx?{jsx:ts.JsxEmit.ReactJSX}:{}),esModuleInterop:true}}).outputText,out:any={};
 new Function('require','exports','fetch','console',code)((n:string)=>mocks[n]||(n.startsWith('./')?need(`../src/lib/${n.slice(2)}`):n==='next/link'||n==='@/components/AppLink'?{__esModule:true,default:(p:any)=>React.createElement('a',p)}:need(n)),out,provider,{error:()=>{}});return out;
}
mocks['./myla-tools']=load('lib/myla-tools.ts');
const agent=load('lib/myla-agent.ts'),{mylaToolbox}=mocks['./myla-tools'];
const config:any={modules:MODULES.map(m=>m.id),resources:RESOURCES.map(r=>r.id),currency:{base:'USD',rates:{ZWG:25}}};
const auth=(role='OWNER'):any=>({role,config,orgId:'o',userId:'u',org:{baseCurrency:'USD'}});
const full={kind:null,entityId:null,projectIds:[],clientIds:[],departments:[]};
const TODAY='2026-12-22',box=(role='OWNER')=>mylaToolbox(auth(role),'acme',mylaResources(role,config),TODAY);
const call=(name:string,input:any,id='1')=>({id,type:'function',function:{name,arguments:JSON.stringify(input)}});
const say=(content:string)=>({content}),use=(...tool_calls:any[])=>({content:'',tool_calls});
const ask=(question:string,past:any[]=[],role='OWNER',steps:string[]=[])=>{sent=[];return agent.converse({a:auth(role),org:'acme',question,allowed:mylaResources(role,config),past,stop:new AbortController().signal,step:(t:string)=>steps.push(t)});};
async function main(){
 scope=full;
 data={
  clients:[{id:'c1',number:'CLI-1',name:'Westgate',phone:'1'},{id:'c2',number:'CLI-2',name:'Delta <b>Ltd</b>',phone:'2'}],
  arInvoices:[
   {id:'i1',number:'INV-1',name:'Stage 1',clientId:'c1',total:1000,amountPaid:250.5,currency:'USD',status:'PARTIALLY_PAID',dueDate:'2026-12-01',invoiceDate:'2026-10-05'},
   {id:'i2',number:'INV-2',name:'Stage 2',clientId:'c1',total:500,amountPaid:0,currency:'USD',status:'ISSUED',dueDate:'2026-12-22',invoiceDate:'2026-11-05'},
   {id:'i3',number:'INV-3',name:'Pump',clientId:'c2',total:5000,currency:'ZWG',status:'ISSUED',dueDate:'2026-11-01',invoiceDate:'2026-11-09'},
   {id:'i4',number:'INV-4',name:'Draft',clientId:'gone',total:9999,currency:'USD',status:'DRAFT',dueDate:'2026-01-01'}],
  employees:[{id:'e1',number:'EMP-1',name:'Tendai',nationalId:'63-SECRET',emergencyContact:'SECRET',basicSalary:900}],
  payments:[{id:'p1',number:'PAY-1',name:'x',bankAccount:'SECRET-ACC',amount:5}],
  estimates:[{id:'q1',number:'EST-1',name:'Wall',total:100,items:[{description:'Bricks',qty:2,unit:'each',unitPrice:50}]}],
 };
 let b=await box();
 // Exact figures, kept apart by currency, with a stated conversion.
 let r=await b.run('total_records',{register:'arInvoices',filters:[{field:'status',op:'is_not',value:'DRAFT'}],measures:[{field:'outstanding',calculate:'sum'}]});
 assert.deepEqual(r.results,[{currency:'ZWG',records:1,sum_outstanding:5000},{currency:'USD',records:2,sum_outstanding:1249.5}]);assert.equal(r.converted_total.sum_outstanding,1449.5);
 r=await b.run('total_records',{register:'arInvoices',group_by:'invoiceDate',period:'month'});assert.deepEqual(r.results.map((x:any)=>[x.group,x.records]),[['2026-10',1],['2026-11',2],['Not set',1]]);
 r=await b.run('find_records',{register:'arInvoices',filters:[{field:'overdue',op:'is',value:true}],sort_by:'dueDate'});assert.deepEqual(r.records.map((x:any)=>x.number),['INV-3','INV-1']); // Due today is not overdue.
 r=await b.run('find_records',{register:'arInvoices',filters:[{field:'clientId',op:'is',value:'westgate'},{field:'total',op:'more_than',value:600}]});assert.equal(r.matching,1);assert.equal(r.records[0].clientId,'Westgate');
 r=await b.run('find_records',{register:'arInvoices',text:'westgate stage'});assert.equal(r.matching,2);
 r=await b.run('find_records',{register:'arInvoices',text:'draft',fields:['clientId']});assert.equal(r.records[0].clientId,'not available');
 r=await b.run('find_records',{register:'arInvoices',limit:999});assert.ok(r.shown<=25);
 r=await b.run('open_record',{register:'estimates',record:'est-1'});assert.deepEqual(r.lines,[{description:'Bricks',quantity:2,unit:'each',unit_price:50}]);
 for(const bad of [['find_records',{register:'users'}],['find_records',{register:'clients',filters:[{field:'nope',op:'is',value:1}]}],['find_records',{register:'clients',filters:[{field:'name',op:'like',value:'x'}]}],['total_records',{register:'clients',measures:[{field:'name',calculate:'sum'}]}],['find_records',{register:'arInvoices',filters:[{field:'dueDate',op:'less_than',value:'soon'}]}]] as const)await assert.rejects(()=>Promise.resolve().then(()=>b.run(bad[0],bad[1])),MylaActionError,JSON.stringify(bad));
 // Identifiers are withheld from everyone, and cannot be probed by a filter or a search.
 for(const [register,field] of [['employees','nationalId'],['employees','emergencyContact'],['payments','bankAccount']])await assert.rejects(()=>b.run('find_records',{register,filters:[{field,op:'contains',value:'S'}]}),/no field/);
 assert.equal((await b.run('find_records',{register:'employees',text:'SECRET'})).matching,0);
 assert.doesNotMatch(JSON.stringify([await b.run('open_record',{register:'employees',record:'EMP-1'}),await b.run('open_record',{register:'payments',record:'PAY-1'}),b.guide()]),/SECRET|nationalId|bankAccount|emergencyContact/);
 // Registers and job costs follow the role.
 for(const role of ['SITE_ENGINEER','CLIENT_EXTERNAL','SUBCONTRACTOR_EXTERNAL']){const t=await box(role);await assert.rejects(()=>Promise.resolve().then(()=>t.run('find_records',{register:'employees'})),/not available/);assert.doesNotMatch(t.guide(),/^employees /m);}
 assert.equal((await box('CLIENT_EXTERNAL')).withJobCosts,false);await assert.rejects(async()=>(await box('CLIENT_EXTERNAL')).run('job_costs',{}),/not available/);
 const job={id:'j1',number:'PRJ-1',name:'Tower',clientName:'Westgate',status:'ACTIVE',contractValue:10,revisedContract:10,budget:8,actualCost:3,committed:1,forecastFinalCost:7,forecastAvailable:true,billed:5,received:2,cashGap:3,forecastMargin:3,marginPct:30,flags:['Low']};
 jobs={base:'USD',jobs:[job],summary:{...job,provisionalJobs:1,unknownCostJobs:0},currency:{missingRates:[]}};
 r=await b.run('job_costs',{job:'tower'});assert.equal(r.jobs[0].still_owed,3);assert.equal(r.limited,undefined);assert.match((await b.run('job_costs',{})).note,/leaves out jobs \(1\)/);
 // A register someone cannot open must read as unknown, never as zero.
 r=JSON.parse(JSON.stringify(await (await box('PROJECT_MANAGER')).run('job_costs',{})));
 const pm=mylaResources('PROJECT_MANAGER',config);if(!pm.includes('arInvoices')){assert.equal(r.jobs[0].invoiced,undefined);assert.equal(r.all_jobs.invoiced,undefined);assert.match(r.limited,/invoices/);}
 // Changes: only what the person said, for a record that exists, with permission.
 const intent=await b.change({operation:'update',register:'clients',record:'CLI-1',values:{phone:'+263 77 201 5566'}},'change its phone to +263 77 201 5566');
 assert.equal(intent.targetId,'c1');assert.deepEqual(intent.values,{phone:'+263 77 201 5566'});
 await assert.rejects(()=>b.change({operation:'update',register:'clients',record:'CLI-1',values:{phone:'+263 99 999 9999'}},'change its phone'),/did not state/);
 await assert.rejects(()=>b.change({operation:'update',register:'clients',record:'CLI-1',values:{creditLimit:15000}},'credit limit 5 000'),/did not state/);
 assert.equal((await b.change({operation:'update',register:'clients',record:'CLI-1',values:{creditLimit:15000}},'credit limit 15,000')).values.creditLimit,15000);
 await assert.rejects(()=>b.change({operation:'delete',register:'clients',record:'CLI-9'},'x'),/exact record/);
 denied='delete';await assert.rejects(()=>b.change({operation:'delete',register:'clients',record:'CLI-1'},'x'),/Not allowed/);denied='';

 // The conversation: lookups, memory, steps, links and figures.
 const steps:string[]=[];
 model=x=>x.messages.at(-1).role==='user'?{...use(call('total_records',{register:'arInvoices',measures:[{field:'outstanding',calculate:'sum'}]}),call('find_records',{register:'clients'},'2')),reasoning_details:[{t:1}]}:say('Westgate (CLI-1) owes USD 1,249.50 on INV-1.');
 let a=await ask('How much?',[{question:'Hello',answer:'Good morning.'}],'OWNER',steps);
 assert.equal(a.chat,true);assert.equal(a.note,undefined);assert.deepEqual(a.links.map((l:any)=>l.text).sort(),['CLI-1','Westgate']); // INV-1 was only totalled, so it has no link.
 assert.deepEqual(steps,['Reading your question','Calculating from invoices','Searching clients','Reviewing the results']);
 assert.deepEqual(sent.map(x=>x.first),[true,false]);assert.deepEqual(sent[0].messages.slice(1).map((m:any)=>m.content),['Hello','Good morning.','How much?']);
 assert.ok(sent[1].messages.find((m:any)=>m.reasoning_details));assert.equal(sent[1].messages.filter((m:any)=>m.role==='tool').length,2);
 assert.deepEqual(a.basis.registers.sort(),['arInvoices','clients',...a.basis.registers.filter((x:string)=>!['arInvoices','clients'].includes(x))].sort());
 // A made-up total is sent back once, then marked.
 model=x=>x.messages.at(-1).role==='tool'||x.messages.at(-1).role==='user'&&/Automatic check/.test(x.messages.at(-1).content)?say('The total is USD 77,777.'):use(call('total_records',{register:'arInvoices'}));
 a=await ask('Total?');assert.equal(sent.length,3);assert.match(sent[2].messages.at(-1).content,/77,777/);assert.match(a.note,/Verify/);
 assert.deepEqual(agent.unsupportedFigures('On 12 October 2026, INV-0004 for USD 1,430 (4.5%) of 2026-10','{"x":1430.4}'),[]);
 assert.deepEqual(agent.unsupportedFigures('USD 1,431.10','{"x":1430.4}'),['1,431.10']);
 // Tool mistakes go back to the model; a change ends the turn and writes nothing.
 model=x=>x.messages.at(-1).role==='user'?use(call('find_records',{register:'zzz'})):say(`Seen ${x.messages.at(-1).content.includes('not available')}`);
 assert.equal((await ask('x')).answer,'Seen true');
 model=()=>use(call('request_change',{operation:'update',register:'clients',record:'CLI-1',values:{phone:'0772015566'}}));
 a=await ask('Change its phone to 0772015566',[{question:'Find Westgate',answer:'Westgate (CLI-1)'}]);assert.equal(a.actionIntent.targetId,'c1');assert.equal(sent.length,1);assert.match(a.answer,/Nothing is saved until you approve/);
 // Never endless, and service failures keep their code.
 model=x=>x.final?say('Enough.'):use(call('find_records',{register:'clients'}));assert.equal((await ask('loop')).answer,'Enough.');assert.equal(sent.length,7);assert.equal(sent.at(-1).final,true);
 model=()=>Response.json({error:'x'},{status:429});await assert.rejects(()=>ask('x'),(e:any)=>e.status===429&&e.body.code==='MYLA_LIMIT');
 // The backup model never receives the first model's reasoning.
 let turn=0;const real=model;model=()=>{turn++;return turn===1?{...use(call('find_records',{register:'clients'})),reasoning_details:[1]}:turn===2?Response.json({backup:true,message:use(call('find_records',{register:'clients'}))}):say('Done');};
 await ask('x');assert.equal(sent[2].backup,true);assert.ok(sent[2].messages.every((m:any)=>!m.reasoning_details));model=real;

 // A saved answer returns only while every access behind it remains.
 const site={kind:'staff',entityId:'e1',projectIds:['a','b'],clientIds:[],departments:[]},me=auth('PROJECT_MANAGER');
 const basis=agent.answerBasis(me,site,['projects','job-costs']);
 assert.equal(agent.basisStands(basis,me,{...site,projectIds:['a','b','c']},['projects'],true),true);
 assert.equal(agent.basisStands(basis,me,{...site,projectIds:['a']},['projects'],true),false);
 assert.equal(agent.basisStands(basis,me,site,[],true),false);assert.equal(agent.basisStands(basis,me,site,['projects'],false),false);
 assert.equal(agent.basisStands(agent.answerBasis(auth(),full,['projects']),me,site,['projects'],true),false);assert.equal(agent.basisStands(undefined,auth(),full,[],true),false);

 // Text from the model is never HTML, and only Myla's own record links are links.
 const text=load('components/MylaText.tsx',true),html=renderToStaticMarkup(React.createElement(text.default,{text:'Hi **Westgate**, see [x](https://evil.test) <img src=x onerror=1>\n\n- INV-1\n- INV-12\n\n| Job | Owed |\n|---|---:|\n| Westgate | USD 1,000 |',links:[{text:'Westgate',href:'/acme/m/clients?open=c1'},{text:'INV-1',href:'/acme/m/arInvoices?open=i1'},{text:'Job',href:'https://evil.test'}]}));
 assert.doesNotMatch(html,/<img|href="https/);assert.equal((html.match(/<a /g)||[]).length,3);assert.match(html,/<li[^>]*>INV-12<\/li>/);assert.match(html,/<table/);assert.match(html,/text-right[^>]*>USD 1,000/);
 console.log('PASS Myla conversation: exact totals by currency, role limits, withheld identifiers, unknown figures never shown as zero, grounded changes with no write, memory, bounded loop, backup model, saved-answer access and safe text. Made-up records and a scripted model only.');
}
main().catch(e=>{console.error(e);process.exit(1);});
