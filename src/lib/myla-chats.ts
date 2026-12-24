/* Saved Myla chats. Everything goes through the signed-in person's own client,
 * so Postgres returns their chats only. A suggested search keeps record ids. A
 * written answer keeps its text, and is shown again only while the person still
 * has every access it relied on. */
import type {AuthCtx} from './auth';
import {buildScope,scopePortal} from './access';
import {recordsClient,supabase,supabaseAdmin} from './supabase';
import {describeRows,mayShow,MYLA_ROW} from './myla-lookup';
import {MYLA_LABELS,mylaResources,type MylaAnswer,type MylaChatSummary,type MylaOutcome,type MylaRecord,type MylaResource,type MylaTurn} from './ask-myla';

import {basisStands,type Past} from './myla-agent';
import {jobCostsAllowed} from './myla-tools';

export const CHAT_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LISTED=100,TURNS=100;
const REMEMBERED=6;
type Saved=Omit<MylaAnswer,'records'>&{recordIds:string[]};

export const chatTitle=(text:string)=>{const t=text.replace(/\s+/g,' ').trim();return t.length>70?`${t.slice(0,69).trimEnd()}…`:t;};

export async function listChats(a:AuthCtx):Promise<MylaChatSummary[]>{
  const {data,error}=await (await supabase()).from('myla_chats').select('id,title,updated_at').eq('organization_id',a.orgId).eq('user_id',a.userId).order('updated_at',{ascending:false}).limit(LISTED);
  if(error)throw new Error('Chats unavailable');
  return (data||[]).map(c=>({id:c.id,title:c.title,updatedAt:c.updated_at}));
}
async function ownChat(a:AuthCtx,id:string){
  const sb=await supabase();
  const {data,error}=await sb.from('myla_chats').select('id,title').eq('id',id).eq('organization_id',a.orgId).eq('user_id',a.userId).maybeSingle();
  if(error)throw new Error('Chats unavailable');
  return data?{sb,chat:data as {id:string;title:string}}:null;
}
/** The last few turns of a chat, so "and the unpaid ones?" can be understood. An
 * earlier answer is left out once the person has lost access it relied on. */
export async function earlierTurns(a:AuthCtx,id:string,allowed:MylaResource[]):Promise<Past[]>{
  const own=await ownChat(a,id);if(!own)return [];
  const {data}=await own.sb.from('myla_chat_turns').select('question,reply').eq('chat_id',id).order('created_at',{ascending:false}).limit(REMEMBERED);
  const turns=(data||[]).reverse() as {question:string;reply:Saved}[];if(!turns.length)return [];
  const scope=turns.some(t=>t.reply?.chat)?await buildScope(a):null;
  return turns.map(({question,reply})=>({question:String(question).slice(0,2000),answer:remembered(reply,!!scope&&basisStands(reply?.basis,a,scope,allowed,jobCostsAllowed(a,allowed)))}));
}
function remembered(reply:Saved,stands:boolean):string{
  if(reply?.actionIntent)return `(Opened a review to ${reply.actionIntent.operation} a record in ${MYLA_LABELS[reply.actionIntent.resource]||'a register'}. Whether it was approved is not known here.)`;
  if(reply?.chat)return stands?`${String(reply.answer).slice(0,3000)}${reply.doc?`\n(The person sent these files: ${reply.doc.files.map(f=>`"${f.name}"`).join(', ')}. ${reply.doc.files.some(f=>f.id)?'Use read_document with the file name to answer more about them.':'They were not kept, so they must be sent again to be read.'})`:''}`:'(This earlier answer is no longer available to the person.)';
  // A suggested search: say what ran, so the same records can be looked up again.
  return `${String(reply?.answer||'')} (Myla ran a built-in search: register ${reply?.resource||'none'}, ${reply?.filter||'none'}. The records were listed on screen.)`;
}
export async function saveTurn(a:AuthCtx,chatId:string|null,question:string,answer:MylaAnswer):Promise<{chatId:string;turnId:string;title:string}|null>{
  const {records,...rest}=answer,reply:Saved={...rest,recordIds:records.map(r=>r.id)};
  let sb=await supabase(),chat:{id:string;title:string}|null=null;
  if(chatId){const own=await ownChat(a,chatId);if(!own)return null;({sb,chat}=own);}
  else{
    const {data,error}=await sb.from('myla_chats').insert({organization_id:a.orgId,user_id:a.userId,title:chatTitle(question)}).select('id,title').single();
    if(error||!data)return null;chat=data;
  }
  const {data:turn,error}=await sb.from('myla_chat_turns').insert({chat_id:chat!.id,question,reply}).select('id').single();
  if(error||!turn){if(!chatId)await sb.from('myla_chats').delete().eq('id',chat!.id);return null;}
  if(chatId)await sb.from('myla_chats').update({updated_at:new Date().toISOString()}).eq('id',chatId);
  return {chatId:chat!.id,turnId:turn.id,title:chat!.title};
}
/** Remembers which proposal came from a question. Losing it only costs history. */
export async function linkProposal(turnId:unknown,proposalId:string){
  if(typeof turnId!=='string'||!CHAT_ID.test(turnId))return;
  try{await (await supabase()).from('myla_chat_turns').update({proposal_id:proposalId}).eq('id',turnId);}catch{/* the change itself is unaffected */}
}
export async function renameChat(a:AuthCtx,id:string,title:string){
  const {data,error}=await (await supabase()).from('myla_chats').update({title}).eq('id',id).eq('organization_id',a.orgId).eq('user_id',a.userId).select('id').maybeSingle();
  if(error)throw new Error('Chats unavailable');return !!data;
}
export async function deleteChat(a:AuthCtx,id:string){
  const {data,error}=await (await supabase()).from('myla_chats').delete().eq('id',id).eq('organization_id',a.orgId).eq('user_id',a.userId).select('id').maybeSingle();
  if(error)throw new Error('Chats unavailable');return !!data;
}
export async function openChat(a:AuthCtx,org:string,id:string):Promise<{id:string;title:string;turns:MylaTurn[]}|null>{
  const own=await ownChat(a,id);if(!own)return null;
  const {data,error}=await own.sb.from('myla_chat_turns').select('id,question,reply,proposal_id').eq('chat_id',id).order('created_at',{ascending:false}).limit(TURNS);
  if(error)throw new Error('Chats unavailable');
  const turns=(data||[]).reverse().map(t=>({...t,reply:t.reply as Saved})),allowed=mylaResources(a.role,a.config);
  // Read the records again, as they are now and as this person may see them now.
  const scope=await buildScope(a),sb=await recordsClient(a.orgId,scopePortal(scope));
  const wanted=new Map<MylaResource,{ids:Set<string>;status:boolean}>();
  for(const {reply} of turns){
    const r=reply.resource as MylaResource|undefined;if(!r||!allowed.includes(r)||!reply.recordIds?.length)continue;
    const w=wanted.get(r)||{ids:new Set<string>(),status:false};reply.recordIds.forEach(x=>w.ids.add(x));wanted.set(r,w);
  }
  const shown=new Map<string,MylaRecord>();
  await Promise.all([...wanted].map(async([resource,{ids}])=>{
    const all=[...ids];
    // Short batches keep the request address within its limit.
    for(let i=0;i<all.length;i+=100){
      const {data:rows,error:failed}=await sb.from('records').select(MYLA_ROW).eq('organization_id',a.orgId).eq('resource',resource).is('deleted_at',null).in('id',all.slice(i,i+100)).abortSignal(AbortSignal.timeout(10000));
      if(failed)throw new Error('Records unavailable');
      const visible=((rows||[]) as any[]).filter(r=>mayShow(scope,resource,r));
      for(const r of await describeRows({sb,orgId:a.orgId,org,scope,config:a.config,allowed},resource,visible,true))shown.set(`${resource}:${r.id}`,r);
    }
  }));
  const outcomes=await proposalOutcomes(a,org,turns.map(t=>t.proposal_id).filter(Boolean),allowed);
  return {...own.chat,turns:turns.map(({id:turnId,question,reply,proposal_id})=>{
    const {recordIds=[],basis,...rest}=reply;
    if(reply.chat&&!reply.actionIntent){
      return {id:turnId,question,reply:basisStands(basis,a,scope,allowed,jobCostsAllowed(a,allowed))?{...rest,records:[]}:{chat:true as const,answer:'This answer is no longer available, because your access has changed.',checkedAt:reply.checkedAt,records:[]}};
    }
    if(reply.resource&&!allowed.includes(reply.resource as MylaResource))return {id:turnId,question,reply:{answer:'You no longer have access to these records',note:'Contact your administrator to request access.',checkedAt:reply.checkedAt,records:[]}};
    const records=recordIds.flatMap(x=>shown.get(`${reply.resource}:${x}`)||[]);
    return {id:turnId,question,reply:{...rest,records,missing:recordIds.length-records.length},outcome:reply.actionIntent?outcomes.get(proposal_id)||{state:'none' as const,title:'',href:''}:undefined};
  })};
}
/** What really became of each change, read from the approval record itself. */
async function proposalOutcomes(a:AuthCtx,org:string,ids:string[],allowed:MylaResource[]){
  const found=new Map<string,MylaOutcome>();if(!ids.length)return found;
  const {data}=await supabaseAdmin().from('myla_action_proposals').select('id,state,operation,resource,review,result_id,target_id').eq('organization_id',a.orgId).eq('requester_id',a.userId).in('id',ids);
  for(const p of data||[]){
    if(!allowed.includes(p.resource))continue;
    const target=p.operation==='delete'&&p.state==='succeeded'?null:p.result_id||p.target_id;
    const fields=p.operation==='delete'?'':(p.review?.changes||[]).filter((c:any)=>p.operation==='update'||c.after!=null&&c.after!=='').map((c:any)=>c.label).slice(0,6).join(', ');
    found.set(p.id,{state:p.state,title:[p.operation==='create'?`New record in ${MYLA_LABELS[p.resource as MylaResource].toLowerCase()}`:p.review?.record,fields].filter(Boolean).join(' · '),
      href:target?(p.resource==='projects'?`/${encodeURIComponent(org)}/projects/${encodeURIComponent(target)}`:`/${encodeURIComponent(org)}/m/${p.resource}?open=${encodeURIComponent(target)}`):''});
  }
  return found;
}
