import {actionGuard,MylaActionError} from '@/lib/myla-actions';
import {countMylaRecords} from '@/lib/myla-count';
import {describeRows,mayShow,MYLA_ROW} from '@/lib/myla-lookup';
import {CHAT_ID,earlierTurns,saveTurn} from '@/lib/myla-chats';
import {NextResponse} from 'next/server';
import {apiAuth,type AuthCtx} from '@/lib/auth';
import {billingGuard} from '@/lib/guard';
import {recordsClient} from '@/lib/supabase';
import {converse,MylaServiceError} from '@/lib/myla-agent';
import {buildScope,scopePortal} from '@/lib/access';
import {mylaResources,builtInMylaPlan,matchesMylaPlan,mylaHeadline,MYLA_LABELS,type MylaAnswer,type MylaResource} from '@/lib/ask-myla';
export const runtime='nodejs';
export const maxDuration=120;
type Reply={body:any;status:number};
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(req:Request,{params}:{params:Promise<{org:string}>}){
  const {org}=await params;const a=await apiAuth(org);if(!a)return reply({error:'Unauthorized'},401);
  const allowed=mylaResources(a.role,a.config);if(!allowed.length)return reply({error:'No supported records are available with your current access.'},403);
  const billing=billingGuard(a);if(billing)return billing;
  if(a.temporaryPassword)return reply({error:'Change your temporary password before asking Myla.'},403);
  const raw=await req.text();if(raw.length>4000)return reply({error:'Please shorten your question.'},413);
  let b:any;try{b=JSON.parse(raw);}catch{return reply({error:'Invalid request'},400);}
  const question=typeof b?.question==='string'?b.question.trim():'';
  if(!question||question.length>2000||b?.consent!==true)return reply({error:'Enter a question to continue.'},400);
  // `chat` is an id to continue, null to start one, or absent to save nothing.
  const keep=b.chat!==undefined,chatId=typeof b.chat==='string'&&CHAT_ID.test(b.chat)?b.chat as string:null;
  if(keep&&b.chat!==null&&!chatId)return reply({error:'Invalid request'},400);
  const stop=new AbortController();
  const run=async(onStep:(text:string)=>void):Promise<Reply>=>{
    const steps:string[]=[];
    const result=await answer({a,org,question,allowed,chatId,stop:stop.signal,step:text=>{steps.push(text);onStep(text);}});
    if(result.status!==200)return result;
    const {basis,...shown}=result.body as MylaAnswer,body={...shown,steps};
    // A question that was stopped leaves no trace.
    if(!keep||stop.signal.aborted)return {status:200,body};
    const saved=await saveTurn(a,chatId,question,{...body,...(basis?{basis}:{})}).catch(()=>null);
    return {status:200,body:{...body,saved:saved||false}};
  };
  if(!req.headers.get('accept')?.includes('application/x-ndjson')){const r=await run(()=>{});return reply(r.body,r.status);}
  // One JSON object per line: each step as it starts, then the outcome.
  const text=new TextEncoder();
  return new Response(new ReadableStream({
    async start(out){
      const send=(value:unknown)=>{if(!stop.signal.aborted)try{out.enqueue(text.encode(JSON.stringify(value)+'\n'));}catch{/* the reader has gone */}};
      const {body,status}=await run(step=>send({step})).catch(()=>({status:502,body:{error:'Myla could not load your records. Try again shortly. Nothing was changed.'}}));
      send(status===200?{answer:body}:{error:body,status});
      try{out.close();}catch{/* already closed */}
    },
    cancel(){stop.abort();},
  }),{headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'}});
}
async function answer({a,org,question,allowed,chatId,stop,step}:{a:AuthCtx;org:string;question:string;allowed:MylaResource[];chatId:string|null;stop:AbortSignal;step:(text:string)=>void}):Promise<Reply>{
  const reply=(body:MylaAnswer|{error:string},status=200):Reply=>({body,status});
  try{
    // The suggested searches have one exact meaning, so they skip the AI service.
    const plan=builtInMylaPlan(question);
    if(!plan?.resource){
      const past=chatId?await earlierTurns(a,chatId,allowed).catch(()=>[]):[];
      return reply(await converse({a,org,question,allowed,past,stop,step}));
    }
    const checkedAt=new Date().toISOString();
    if(!allowed.includes(plan.resource))return reply({answer:'You do not have access to these records',note:'Contact your administrator to request access. No records were read.',checkedAt,records:[]});
    const label=MYLA_LABELS[plan.resource].toLowerCase(),ran={resource:plan.resource,filter:plan.filter,query:plan.query};
    if(plan.filter.startsWith('prepare-')){
      const operation=plan.filter.slice(8) as 'create'|'update'|'delete';
      step('Checking your permissions');
      await actionGuard(a,plan.resource,operation);
      // The answer only opens a review. Nothing is written without an approval.
      return reply({answer:'Nothing has been changed yet',checkedAt,records:[],...ran,actionIntent:{resource:plan.resource,operation,request:question,hasDetails:false}});
    }
    const scope=await buildScope(a);const sb=await recordsClient(a.orgId,scopePortal(scope));
    if(plan.filter==='count'){
      step(`Counting ${label}`);
      const result=await countMylaRecords(sb,a.orgId,plan.resource,scope);
      return reply({answer:result.complete?mylaHeadline(plan,result.count??0,false):`This list is too large to count here`,
        note:result.complete?`Counts all the ${label} you have access to, in every status.`:'Open the full list to view the total.',
        checkedAt,records:[],...ran,register:{label:`View all ${label}`,href:`/${encodeURIComponent(org)}/m/${plan.resource}`}});
    }
    step(`Searching ${label}`);
    let query=sb.from('records').select(MYLA_ROW).eq('organization_id',a.orgId).eq('resource',plan.resource).is('deleted_at',null);
    if(plan.query)query=query.ilike('search_text',`%${plan.query}%`);
    // Bounded candidate window, RLS plus explicit row-scope defence. Do not
    // expose pre-scope counts or claim that this window is the whole register.
    const {data,error}=await query.order('created_at',{ascending:false}).order('id',{ascending:true}).limit(201).abortSignal(AbortSignal.any([stop,AbortSignal.timeout(10000)]));
    if(error)throw new Error('Records unavailable');
    const rows=((data||[]) as any[]).slice(0,200).filter(r=>mayShow(scope,plan.resource!,r));
    if(rows.length)step(`Checking ${rows.length} ${rows.length===1?'record':'records'}`);
    const matches=rows.filter(r=>matchesMylaPlan({...r.data,status:r.status},plan,checkedAt.slice(0,10)));
    const records=await describeRows({sb,orgId:a.orgId,org,scope,config:a.config,allowed},plan.resource,matches.slice(0,12),['search','recent'].includes(plan.filter),step);
    const more=(data||[]).length>200;
    return reply({answer:mylaHeadline(plan,matches.length,more),note:`Checked ${more?`your 200 newest ${plan.filter==='search'?'matching ':''}${label}`:`all the ${label} you have access to`}${matches.length>12&&plan.filter!=='recent'?'. Showing the newest 12':''}`,checkedAt,records,...ran,register:{label:`View all ${label}`,href:`/${encodeURIComponent(org)}/m/${plan.resource}`}});
  }catch(e){if(e instanceof MylaServiceError)return reply(e.body,e.status);if(e instanceof MylaActionError)return reply({error:e.message},e.status);return reply({error:'Myla could not load your records. Try again shortly. Nothing was changed.'},502);}
}
