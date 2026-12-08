import {NextResponse} from 'next/server';
import {apiAuth} from '@/lib/auth';
import {supabase,supabaseEnv} from '@/lib/supabase';
import {RESOURCES} from '@/lib/resources';
import {buildScope} from '@/lib/access';
import {actionGuard,MylaActionError} from '@/lib/myla-actions';
import {conversationSchema,parseConversationDraft} from '@/lib/myla-conversation';
import {resolveMylaTargets} from '@/lib/myla-targets';
import {mylaServiceFailure} from '@/lib/ask-myla';
export const maxDuration=90;
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(req:Request,{params}:{params:Promise<{org:string}>}){
 const a=await apiAuth((await params).org);if(!a)return reply({error:'Unauthorized'},401);
 try{
  const text=await req.text();if(text.length>5000)return reply({error:'Please shorten the request.'},413);
  const b=JSON.parse(text);const def=RESOURCES.find(r=>r.id===b.resource);
  if(!def||!['create','update','delete'].includes(b.operation)||typeof b.question!=='string'||b.question.length<3||b.question.length>2000||b.consent!==true)return reply({error:'Invalid action request'},400);
  await actionGuard(a,def.id,b.operation);
  const {url,serviceKey}=supabaseEnv();if(!url||!serviceKey)return reply(mylaServiceFailure(503),503);
  const response=await fetch(`${url}/functions/v1/ai-quotation`,{method:'POST',headers:{Authorization:`Bearer ${serviceKey}`,apikey:serviceKey,'Content-Type':'application/json'},body:JSON.stringify({task:'action-draft',prompt:b.question,orgId:a.orgId,userId:a.userId,rates:[],currency:'USD',action:{operation:b.operation,resource:def.id,fields:conversationSchema(def,a.config)}}),signal:AbortSignal.timeout(60000),cache:'no-store'});
  const body=await response.json().catch(()=>null);if(!response.ok)return reply(mylaServiceFailure(response.status,body),response.status===429?429:502);
  let draft;try{draft=parseConversationDraft(body?.suggestion,b.question,b.operation,def,a.config);}catch{return reply({error:'I could not ground every proposed value in your request. Please use explicit field values or complete the review form. Nothing changed.'},422);}
  const targets=b.operation==='create'?{candidates:[],complete:true}:await resolveMylaTargets(await supabase(),a.orgId,def.id,draft.targetQuery,await buildScope(a));
  return reply({draft:{...draft,...targets,operation:b.operation,resource:def.id},note:'Values copied from your request, not saved. Select the intended record and review before approval.'});
 }catch(e){return reply({error:e instanceof MylaActionError?e.message:'Drafting or record search failed. Nothing was changed.'},e instanceof MylaActionError?e.status:502);}
}
