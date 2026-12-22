import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {canUseQuotationAI,parseSuggestion,prepareAIDraft} from '../src/lib/ai-quotation';
import {availableAIModes,canUseAIMode,parseWritingDraft,isAIMode} from '../src/lib/ai-assistant';
const all={modules:['estimating','projects','fieldOps','crm'],resources:['estimates','projects','dailyLogs','clients']};
assert.equal(isAIMode('__proto__'),false);assert.equal(isAIMode('site-report'),true);
for(const mode of ['project-plan','site-report','customer-message'] as const){
 assert.equal(canUseAIMode('OWNER',all,mode),true);
 assert.equal(canUseAIMode('OWNER',{...all,modules:[]},mode),false);
 assert.equal(canUseAIMode('OWNER',{...all,resources:[]},mode),false);
 for(const role of ['VIEWER','CLIENT_EXTERNAL','SUBCONTRACTOR_EXTERNAL','unknown'])assert.equal(canUseAIMode(role,all,mode),false);
}
assert.equal(availableAIModes('OWNER',{modules:['fieldOps'],resources:['dailyLogs']}).join(','),'site-report');
assert.throws(()=>parseWritingDraft({body:'Missing title'}));assert.throws(()=>parseWritingDraft(null));
const writing=parseWritingDraft({title:'Site report',body:'Reported work only',questions:['Missing date',null],assumptions:['Verify'],status:'APPROVED',recipientId:'untrusted'});
assert.deepEqual(Object.keys(writing),['title','body','questions','assumptions']);assert.equal(writing.questions.length,1);
assert.equal(parseWritingDraft({...writing,body:'x'.repeat(14000)}).body.length,12000);
const config={modules:['estimating'],resources:['estimates']};
assert.equal(canUseQuotationAI('OWNER',config),true);
assert.equal(canUseQuotationAI('OWNER',{...config,modules:[]}),false);
assert.equal(canUseQuotationAI('CLIENT',config),false);
const suggestion=parseSuggestion({name:'Job',scope:'Proposed work',questions:['What is the wall height?'],assumptions:['Access available'],items:[{description:'Brickwork',unit:'m2',qty:null,rateId:'fake',unitPrice:999999,status:'APPROVED'}]});
const result=prepareAIDraft(suggestion,[],'USD');
assert.equal(result.draft.status,'DRAFT');assert.equal(result.draft.markup,0);
assert.equal(result.draft.items[0].unitPrice,0);assert.equal(result.draft.items[0].qty,1);
assert.equal(result.warnings.length,1);assert.deepEqual(result.unmeasured,[0]);
// The PDF prints scope and line details, so internal review notes must stay out of both.
assert.equal(result.draft.scope,'Proposed work');assert.equal(result.draft.items[0].detail,'');
const priced=prepareAIDraft({...suggestion,items:[{description:'Brickwork',unit:'wrong unit',qty:2,rateId:'rate-0'}]},[{id:'rate-0',description:'Company brickwork',unit:'m2',unitPrice:12.5}],'USD');
assert.equal(priced.draft.items[0].total,25);assert.equal(priced.draft.items[0].detail,'');assert.match(priced.warnings[1],/saved rate “Company brickwork”/);assert.equal(priced.draft.items[0].unit,'m2');assert.deepEqual(priced.unmeasured,[]);
assert.equal(parseSuggestion({...suggestion,items:[{description:'Bad quantity',qty:Infinity}]}).items[0].qty,null);
assert.throws(()=>parseSuggestion({items:[]}));assert.throws(()=>parseSuggestion({items:[null]}));

// Execute the actual Edge handler with mocked environment/network: no provider costs or secrets.
const source=ts.transpileModule(readFileSync('supabase/functions/ai-quotation/index.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
async function edge(env:Record<string,string>,auth:string,fetcher:typeof fetch,body:any={}){
  let handler:any;
  new Function('Deno','fetch',source)({env:{get:(k:string)=>env[k]},serve:(h:any)=>{handler=h;}},fetcher);
  return handler(new Request('https://example.test',{method:'POST',headers:{authorization:auth},body:JSON.stringify(body)})) as Promise<Response>;
}
async function main(){
 const env={SUPABASE_SERVICE_ROLE_KEY:'server-test',SUPABASE_URL:'https://example.test',OPENROUTER_API_KEY:'provider-test',OPENROUTER_MODEL:'test/model:free'};
 const denyFetch=(async()=>{throw new Error('Network should not be reached');}) as typeof fetch;
 assert.equal((await edge(env,'Bearer user-test',denyFetch)).status,401);
 assert.equal((await edge({...env,OPENROUTER_API_KEY:''},'Bearer server-test',denyFetch)).status,503);
 const body={orgId:'11111111-1111-1111-1111-111111111111',userId:'22222222-2222-2222-2222-222222222222',prompt:'Prepare a quotation for kitchen work',currency:'USD',rates:[]};
 let calls=0;
 const limited=(async()=>{calls++;return Response.json(false);}) as typeof fetch;
 assert.equal((await edge(env,'Bearer server-test',limited,body)).status,429);assert.equal(calls,1);
 const successful=(async(url:any,init:any)=>{
   if(String(url).includes('/rpc/'))return Response.json(true);
   const sent=JSON.parse(init.body);assert.equal(sent.model,'anthropic/claude-haiku-5.5');assert.deepEqual(sent.provider.max_price,{prompt:0.12,completion:0.6});assert.equal(sent.provider.require_parameters,true);assert.equal(sent.provider.allow_fallbacks,false);assert.equal(sent.provider.data_collection,'deny');assert.equal(sent.provider.zdr,true);assert.equal(sent.temperature,undefined);assert.equal(sent.max_tokens,6000);assert.equal(sent.tools,undefined);
   return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(suggestion)}}]});
 }) as typeof fetch;
 const explicit={...env,SUPABASE_SERVICE_ROLE_KEY:'different-runtime-key',MYLA_BACKEND_KEY:'configured-project-key'};
 let rpcChecked=false;
 const explicitFetcher=(async(url:any,init:any)=>{
  if(String(url).includes('/rpc/')){assert.equal(init.headers.apikey,'configured-project-key');assert.equal(init.headers.Authorization,'Bearer configured-project-key');rpcChecked=true;}
  return successful(url,init);
 }) as typeof fetch;
 assert.equal((await edge(explicit,'Bearer configured-project-key',explicitFetcher,body)).status,200);assert.equal(rpcChecked,true);
 assert.equal((await edge(explicit,'Bearer unrelated-project-key',denyFetch,body)).status,401);
 assert.equal((await edge({...env,SUPABASE_SERVICE_ROLE_KEY:'',MYLA_BACKEND_KEY:''},'Bearer ',denyFetch,body)).status,401);
 const modern={...env,SUPABASE_SECRET_KEYS:JSON.stringify({default:'sb_secret_test-backend'})};
 assert.equal((await edge(modern,'Bearer sb_secret_test-backend',successful,body)).status,200);
 assert.equal((await edge(modern,'Bearer sb_secret_other-project',denyFetch,body)).status,401);
 assert.equal((await edge({...env,SUPABASE_SECRET_KEYS:'not-json'},'Bearer sb_secret_test-backend',denyFetch,body)).status,401);
 assert.equal((await edge({...env,SUPABASE_SECRET_KEYS:JSON.stringify({default:'sb_publishable_test'})},'Bearer sb_publishable_test',denyFetch,body)).status,401);
 const response=await edge(env,'Bearer server-test',successful,body);assert.equal(response.status,200);assert.deepEqual((await response.json()).suggestion,suggestion);
 for(const status of [400,401,402,403,404,408,429,500]){
  const failed=await edge(env,'Bearer server-test',(async(url:any)=>String(url).includes('/rpc/')?Response.json(true):Response.json({error:'secret upstream body'},{status})) as typeof fetch,body);
  const result=await failed.json();assert.equal(failed.status,502);assert.match(result.code,/^MYLA_PROVIDER_/);assert.doesNotMatch(JSON.stringify(result),/secret upstream/);
 }
 // Failure sweep: no raw upstream bodies or credentials may reach the app.
 for(const task of ['quotation','ask','project-plan','site-report','customer-message']){
  for(const failure of ['quota-unavailable','provider-denied','provider-throws','truncated','bad-json','missing-content']){
   let providerCalls=0;
   const fetcher=(async(url:any)=>{
    if(String(url).includes('/rpc/'))return failure==='quota-unavailable'?Response.json({error:'private db detail'},{status:500}):Response.json(true);
    providerCalls++;
    if(failure==='provider-denied')return Response.json({error:'private upstream detail'},{status:401});
    if(failure==='provider-throws')throw new Error('private transport detail');
    const content=failure==='bad-json'?'not json':failure==='missing-content'?null:JSON.stringify(suggestion);
    return Response.json({choices:[{finish_reason:failure==='truncated'?'length':'stop',message:{content}}]});
   }) as typeof fetch;
   const failed=await edge(env,'Bearer server-test',fetcher,{...body,task});
   assert.equal(failed.status,failure==='quota-unavailable'?503:502);
   assert.doesNotMatch(await failed.text(),/private|server-test|provider-test/);
   assert.equal(providerCalls,failure==='quota-unavailable'?0:failure==='provider-throws'?2:1);
  }
 }
 // Actual handler: bounded fallback with unchanged privacy, quota and price caps.
 for(const firstStatus of [200,400,401,402,403,404,408,429,500,502,503,504]){
  const models:string[]=[];let reservations=0;
  const fetcher=(async(url:any,init:any)=>{
   if(String(url).includes('/rpc/')){reservations++;return Response.json(true);}
   const sent=JSON.parse(init.body);models.push(sent.model);
   assert.deepEqual(sent.provider.max_price,{prompt:0.12,completion:0.6});
   assert.equal(sent.provider.data_collection,'deny');assert.equal(sent.provider.zdr,true);assert.equal(sent.temperature,undefined);assert.equal(sent.provider.require_parameters,true);assert.equal(sent.provider.allow_fallbacks,false);
   assert.equal(sent.max_tokens,6000);assert.ok(init.signal);
   if(models.length===1&&firstStatus!==200)return Response.json({error:'private provider detail'},{status:firstStatus});
   return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(suggestion)}}]});
  }) as typeof fetch;
  const result=await edge(env,'Bearer server-test',fetcher,body);
  const fallback=[404,408,429,500,502,503,504].includes(firstStatus);
  assert.deepEqual(models,fallback?['anthropic/claude-haiku-5.5','openai/gpt-6-luna']:['anthropic/claude-haiku-5.5']);
  assert.equal(result.status,firstStatus===200||fallback?200:502);assert.equal(reservations,1);
 }
 let attempts=0;
 const failedFallback=(async(url:any)=>{if(String(url).includes('/rpc/'))return Response.json(true);attempts++;if(attempts===1)throw Error('transport');return Response.json({error:'private'},{status:404});}) as typeof fetch;
 assert.equal((await edge(env,'Bearer server-test',failedFallback,body)).status,502);assert.equal(attempts,2);
 let defaultModel='';
 const defaultFetch=(async(url:any,init:any)=>{if(String(url).includes('/rpc/'))return Response.json(true);defaultModel=JSON.parse(init.body).model;return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(suggestion)}}]});}) as typeof fetch;
 assert.equal((await edge({...env,OPENROUTER_MODEL:''},'Bearer server-test',defaultFetch,body)).status,200);assert.equal(defaultModel,'anthropic/claude-haiku-5.5');
 assert.equal((await edge(env,'Bearer server-test',denyFetch,{...body,task:'send-email'})).status,400);
 for(const task of ['project-plan','site-report','customer-message']){
  let reservations=0;
  const writer=(async(url:any,init:any)=>{
   if(String(url).includes('/rpc/')){assert.match(String(url),/reserve_ai_quotation$/);reservations++;return Response.json(true);}
   const sent=JSON.parse(init.body);assert.deepEqual(JSON.parse(sent.messages[1].content),{request:body.prompt});assert.match(sent.messages[0].content,/No database access or tools/);assert.equal(sent.provider.max_price.prompt,0.12);assert.equal(sent.provider.allow_fallbacks,false);
   return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(writing)}}]});
  }) as typeof fetch;
  const res=await edge(env,'Bearer server-test',writer,{...body,task});assert.equal(res.status,200);assert.deepEqual(parseWritingDraft((await res.json()).suggestion),writing);assert.equal(reservations,1);
  assert.equal((await edge(env,'Bearer server-test',limited,{...body,task})).status,429);
 }
 const askFetcher=(async(url:any,init:any)=>{if(String(url).includes('/rpc/'))return Response.json(true);const sent=JSON.parse(init.body);assert.match(sent.messages[0].content,/READ-ONLY record lookup/);assert.match(sent.messages[0].content,/No database records are provided/);assert.deepEqual(JSON.parse(sent.messages[1].content),{request:'jobs'});return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({resource:'projects',filter:'recent',query:''})}}]});}) as typeof fetch;
 assert.equal((await edge(env,'Bearer server-test',askFetcher,{...body,task:'ask',prompt:'jobs'})).status,200);
 assert.equal((await edge(env,'Bearer user-test',denyFetch,{...body,task:'ask'})).status,401);
 assert.equal((await edge(env,'Bearer server-test',limited,{...body,task:'ask'})).status,429);
 const catalogue=[{id:'clients',label:'Clients',description:'Customer register'},{id:'inventory',label:'Stock',description:'Stock records'}];
 const catalogueFetch=(async(url:any,init:any)=>{if(String(url).includes('/rpc/'))return Response.json(true);const sent=JSON.parse(init.body);assert.match(sent.messages[0].content,/Customer register/);assert.match(sent.messages[0].content,/Stock records/);assert.match(sent.messages[0].content,/Never guess a register/);return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({resource:'inventory',filter:'count',query:''})}}]});}) as typeof fetch;
 assert.equal((await edge(env,'Bearer server-test',catalogueFetch,{...body,task:'ask',catalogue})).status,200);
 const actionFetch=(async(url:any,init:any)=>{if(String(url).includes('/rpc/'))return Response.json(true);const sent=JSON.parse(init.body);assert.match(sent.messages[0].content,/explicitly supplied scalar/);assert.match(sent.messages[0].content,/evidence/);assert.match(sent.messages[0].content,/No database records/);assert.deepEqual(JSON.parse(sent.messages[1].content),{request:'Create client Example'});return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({targetQuery:'',changes:[{field:'name',value:'Example',evidence:'Example'}],questions:[]})}}]});}) as typeof fetch;
 assert.equal((await edge(env,'Bearer server-test',actionFetch,{...body,task:'action-draft',prompt:'Create client Example',action:{operation:'create',resource:'clients',fields:[{key:'name',type:'text',label:'Company name'}]}})).status,200);
 // Conversation: one allowance per question, tools forwarded, private reasoning never crosses models.
 {
  const chat={task:'chat',orgId:body.orgId,userId:body.userId,tools:[{type:'function',function:{name:'find_records'}}],messages:[{role:'system',content:'s'},{role:'user',content:'q'},{role:'assistant',content:'',tool_calls:[{id:'1'}],reasoning_details:[{type:'reasoning.encrypted'}]},{role:'tool',tool_call_id:'1',content:'{}'}]};
  for(const [first,backup,status] of [[true,false,200],[false,false,200],[false,false,503],[false,true,200],[false,false,401]] as const){
   let reservations=0;const seen:any[]=[];
   const fetcher=(async(url:any,init:any)=>{
    if(String(url).includes('/rpc/')){reservations++;return Response.json(true);}
    seen.push(JSON.parse(init.body));if(seen.length===1&&status!==200)return Response.json({error:'private'},{status});
    return Response.json({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[{id:'2'}],reasoning_details:[{x:1}]}}]});
   }) as typeof fetch;
   const res=await edge(env,'Bearer server-test',fetcher,{...chat,first,backup}),out=await res.json();
   assert.equal(reservations,first?1:0);assert.equal(res.status,status===401?502:200);
   for(const x of seen){assert.equal(x.provider.zdr,true);assert.equal(x.provider.data_collection,'deny');assert.equal(x.tools.length,1);assert.equal(x.response_format,undefined);}
   assert.deepEqual(seen.map(x=>x.model),backup?['openai/gpt-6-luna']:status===503?['anthropic/claude-haiku-5.5','openai/gpt-6-luna']:['anthropic/claude-haiku-5.5']);
   if(status===503){assert.ok(seen[0].messages[2].reasoning_details);assert.equal(seen[1].messages[2].reasoning_details,undefined);}
   if(res.status===200){assert.equal(out.backup,backup||status===503);assert.equal(out.message.content,'');assert.equal(out.message.tool_calls[0].id,'2');}else assert.doesNotMatch(JSON.stringify(out),/private/);
  }
  assert.equal((await edge(env,'Bearer user-test',denyFetch,chat)).status,401);
  assert.equal((await edge(env,'Bearer server-test',denyFetch,{...chat,messages:[]})).status,400);
  assert.equal((await edge(env,'Bearer server-test',limited,chat)).status,429);
 }
 console.log('AI quotation and writing modes QA passed: permissions, untrusted output, price provenance, draft-only handoff, proxy authentication, configuration and quota enforcement.');
}
main().catch(e=>{console.error(e);process.exit(1);});
