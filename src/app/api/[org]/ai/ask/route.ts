import {actionGuard,MylaActionError} from '@/lib/myla-actions';
import {mylaLinkedField,mylaRecordSummary} from '@/lib/myla-evidence';
import {statusLabel} from '@/lib/labels';
import {isExternal} from '@/lib/catalog';
import {moduleEnabled} from '@/lib/module-visibility';
import {countMylaRecords} from '@/lib/myla-count';
import {NextResponse} from 'next/server';
import {apiAuth} from '@/lib/auth';
import {billingGuard} from '@/lib/guard';
import {recordsClient,supabaseEnv} from '@/lib/supabase';
import {buildScope,rowAllowed,scopePortal} from '@/lib/access';
import {mylaFinancialSummaryUnavailable,mylaCatalogue,mylaResources,builtInMylaPlan,mylaServiceFailure,parseMylaPlan,matchesMylaPlan,mylaRecordLink,mylaHeadline,MYLA_LABELS} from '@/lib/ask-myla';
export const runtime='nodejs';
export const maxDuration=90;
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(req:Request,{params}:{params:Promise<{org:string}>}){
  const {org}=await params;const a=await apiAuth(org);if(!a)return reply({error:'Unauthorized'},401);
  const allowed=mylaResources(a.role,a.config);if(!allowed.length)return reply({error:'No supported records are available with your current access.'},403);
  const billing=billingGuard(a);if(billing)return billing;
  if(a.temporaryPassword)return reply({error:'Change your temporary password before asking Myla.'},403);
  const raw=await req.text();if(raw.length>4000)return reply({error:'Please shorten your question.'},413);
  let b:any;try{b=JSON.parse(raw);}catch{return reply({error:'Invalid request'},400);}
  const question=typeof b?.question==='string'?b.question.trim():'';
  if(question.length<3||question.length>2000||b?.consent!==true)return reply({error:'Enter a question and allow Myla to interpret it.'},400);
  const unavailable=mylaFinancialSummaryUnavailable(question);
  if(unavailable){
    const jobCosts=moduleEnabled(a.config,'reports')&&allowed.includes('projects')&&!isExternal(a.role);
    return reply({answer:unavailable,note:`${jobCosts?'Job costs shows the billed, received and actual cost of each job. ':''}No records were read for this question.`,checkedAt:new Date().toISOString(),records:[],...(jobCosts?{register:{label:'Open Job costs',href:`/${encodeURIComponent(org)}/profitability`}}:{})});
  }
  try{
    const builtIn=builtInMylaPlan(question);let plan=builtIn;
    if(!plan){
    const {url,serviceKey}=supabaseEnv();if(!url||!serviceKey)return reply(mylaServiceFailure(503),503);
    // Provider interprets only the user's question. It never sees database rows
    // and never decides tenancy, roles, SQL, identifiers or destination URLs.
    let response:Response;
    try{response=await fetch(`${url}/functions/v1/ai-quotation`,{method:'POST',headers:{Authorization:`Bearer ${serviceKey}`,apikey:serviceKey,'Content-Type':'application/json'},body:JSON.stringify({task:'ask',prompt:question,orgId:a.orgId,userId:a.userId,rates:[],currency:'USD',catalogue:mylaCatalogue(allowed)}),signal:AbortSignal.timeout(60000),cache:'no-store'});}catch{return reply(mylaServiceFailure(502),502);}
    const result=await response.json().catch(()=>null);
    if(!response.ok){
      // Status only: never log questions, credentials, records or provider bodies.
      console.error('myla_interpretation_failed',{status:response.status,code:mylaServiceFailure(response.status,result).code});
      return reply(mylaServiceFailure(response.status,result),response.status===429?429:502);
    }
    try{plan=parseMylaPlan(result?.suggestion);}catch{return reply(mylaServiceFailure(502),502);}
    }
    const checkedAt=new Date().toISOString();
    if(!plan.resource)return reply({answer:'Please rephrase your question',note:'Specify one record type, such as a client, a quotation number or “overdue invoices”. No records were read.',checkedAt,records:[]});
    if(!allowed.includes(plan.resource))return reply({answer:'You do not have access to these records',note:'Contact your administrator to request access. No records were read.',checkedAt,records:[]});
    if(plan.filter.startsWith('prepare-')){
      const operation=plan.filter.slice(8) as 'create'|'update'|'delete';
      await actionGuard(a,plan.resource,operation);
      // The answer only opens a review. Nothing is written without an approval.
      return reply({answer:'Nothing has been changed yet',checkedAt,records:[],actionIntent:{resource:plan.resource,operation,request:question,hasDetails:!builtIn}});
    }
    const scope=await buildScope(a);const sb=await recordsClient(a.orgId,scopePortal(scope));
    if(plan.filter==='count'){
      const result=await countMylaRecords(sb,a.orgId,plan.resource,scope);
      const label=MYLA_LABELS[plan.resource].toLowerCase();
      return reply({answer:result.complete?mylaHeadline(plan,result.count??0,false):`This list is too large to count here`,
        note:result.complete?`Counts all the ${label} you have access to, in every status.`:'Open the full list to view the total.',
        checkedAt,records:[],register:{label:`View all ${label}`,href:`/${encodeURIComponent(org)}/m/${plan.resource}`}});
    }
    let query=sb.from('records').select('id,title,number,status,project_id,data').eq('organization_id',a.orgId).eq('resource',plan.resource).is('deleted_at',null);
    if(plan.query)query=query.ilike('search_text',`%${plan.query}%`);
    // Bounded candidate window, RLS plus explicit row-scope defence. Do not
    // expose pre-scope counts or claim that this window is the whole register.
    const {data,error}=await query.order('created_at',{ascending:false}).order('id',{ascending:true}).limit(201).abortSignal(AbortSignal.timeout(10000));
    if(error)throw new Error('Records unavailable');
    const rows=(data||[]).slice(0,200).filter(r=>rowAllowed(scope,plan.resource!,{...(r.data||{}),id:r.id,projectId:r.project_id}));
    const matches=rows.filter(r=>matchesMylaPlan({...r.data,status:r.status},plan,checkedAt.slice(0,10)));
    const top=matches.slice(0,12);
    // Name the linked client, job or supplier, under the same permissions.
    const link=mylaLinkedField(plan.resource,a.config),names=new Map<string,string>();
    const ids=link&&allowed.includes(link.resource)?[...new Set(top.map(r=>String(r.data?.[link.key]||'')).filter(Boolean))]:[];
    if(link&&ids.length){
      const {data:linked}=await sb.from('records').select('id,title,project_id,data').eq('organization_id',a.orgId).eq('resource',link.resource).is('deleted_at',null).in('id',ids).abortSignal(AbortSignal.timeout(10000));
      for(const r of linked||[])if(rowAllowed(scope,link.resource,{...(r.data||{}),id:r.id,projectId:r.project_id}))names.set(r.id,String(r.title||''));
    }
    const mixed=new Set(top.map(r=>r.status)).size>1||['search','recent'].includes(plan.filter);
    const records=top.map(r=>{
      const {when,amount}=mylaRecordSummary(plan.resource!,{...r.data,status:r.status},a.config);
      return {id:r.id,title:String(r.title||r.number||'Untitled').slice(0,240),detail:[link&&names.get(String(r.data?.[link.key]||'')),r.number,when,(mixed||r.status==='PARTIALLY_PAID')&&r.status&&statusLabel(r.status)].filter(Boolean).join(' · '),amount,href:mylaRecordLink(org,plan.resource!,r.id)};
    });
    const label=MYLA_LABELS[plan.resource].toLowerCase(),more=(data||[]).length>200;
    return reply({answer:mylaHeadline(plan,matches.length,more),note:`Checked ${more?`your 200 newest ${plan.filter==='search'?'matching ':''}${label}`:`all the ${label} you have access to`}${matches.length>12&&plan.filter!=='recent'?'. Showing the newest 12':''}`,checkedAt,records,register:{label:`View all ${label}`,href:`/${encodeURIComponent(org)}/m/${plan.resource}`}});
  }catch(e){if(e instanceof MylaActionError)return reply({error:e.message},e.status);return reply({error:'Myla could not load your records. Try again shortly. Nothing was changed.'},502);}
}
