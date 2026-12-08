import {buildScope} from '@/lib/access';
import {mylaRecordLink} from '@/lib/ask-myla';
import {NextResponse} from 'next/server';
import {apiAuth} from '@/lib/auth';
import {supabaseAdmin} from '@/lib/supabase';
import {RESOURCES} from '@/lib/resources';
import {actionGuard,prepareMylaAction,MylaActionError} from '@/lib/myla-actions';
import {getRecord,createRecord,updateRecord,deleteRecord,logActivity} from '@/lib/records';
export async function POST(req:Request,{params}:{params:Promise<{org:string;id:string}>}){
 const {org,id}=await params;const a=await apiAuth(org);if(!a)return NextResponse.json({error:'Unauthorized'},{status:401});
 if(!/^[0-9a-f-]{36}$/i.test(id))return NextResponse.json({error:'Invalid proposal.'},{status:400});
 const admin=supabaseAdmin();let claimed=false;
 const finish=async(state:string,resultId?:string)=>{const {error}=await admin.from('myla_action_proposals').update({state,finished_at:new Date().toISOString(),result_id:resultId||null}).eq('id',id).eq('organization_id',a.orgId).eq('requester_id',a.userId).eq('state','executing');if(error)throw new Error('Outcome storage failed');};
 try{
  const raw=await req.text();if(raw.length>1000)throw new MylaActionError('Approval request too large.',413);
  const b=JSON.parse(raw);if((b.approve===true)===(b.cancel===true))throw new MylaActionError('Explicit approval is required.');
  const {data:p,error}=await admin.from('myla_action_proposals').select('*').eq('id',id).eq('organization_id',a.orgId).eq('requester_id',a.userId).maybeSingle();
  if(error||!p)throw new MylaActionError('Proposal unavailable.',404);
  await actionGuard(a,p.resource,p.operation);
  if(p.state!=='pending')throw new MylaActionError('This proposal has already been handled. Check the register; do not resubmit blindly.',409);
  if(Date.parse(p.expires_at)<=Date.now())throw new MylaActionError('Proposal expired. Prepare a new review.',409);
  if(b.cancel===true){const {data:cancelled,error:cancelError}=await admin.from('myla_action_proposals').update({state:'cancelled',finished_at:new Date().toISOString()}).eq('id',id).eq('requester_id',a.userId).eq('organization_id',a.orgId).eq('state','pending').select('id').maybeSingle();if(cancelError||!cancelled)throw new MylaActionError('Proposal could not be cancelled; refresh its state.',409);return NextResponse.json({cancelled:true});}
  // Re-read current record, references, permissions and validation before claim.
  await prepareMylaAction(a,{operation:p.operation,resource:p.resource,targetId:p.target_id,expectedUpdatedAt:p.expected_updated_at,values:p.payload});
  const {data:lock,error:lockError}=await admin.from('myla_action_proposals').update({state:'executing',approved_at:new Date().toISOString()}).eq('id',id).eq('organization_id',a.orgId).eq('requester_id',a.userId).eq('state','pending').gt('expires_at',new Date().toISOString()).select('id').maybeSingle();
  if(lockError||!lock)throw new MylaActionError('Proposal already handled or expired.',409);
  claimed=true;
  await logActivity(a.orgId,a.userId,a.name,'AI_APPROVE',p.resource,`Approved ${p.operation} proposal ${id}`);
  const def=RESOURCES.find(r=>r.id===p.resource)!;
  const result=p.operation==='create'?await createRecord(a.orgId,a.userId,a.name,def,p.payload,a.config.limits,a.config.tax,id):p.operation==='update'?await updateRecord(a.orgId,a.userId,a.name,def,p.target_id,p.payload,{expectedUpdatedAt:p.expected_updated_at}):await deleteRecord(a.orgId,a.userId,a.name,def,p.target_id,p.expected_updated_at);
  if(!result.ok){await finish('failed');return NextResponse.json({error:'The approved action was not completed.',details:result},{status:409});}
  const resultId=p.operation==='create'?id:p.target_id;
  await finish('succeeded',resultId);
  return NextResponse.json({ok:true,operation:p.operation,resource:p.resource,id:resultId});
 }catch(e){
  if(claimed){try{await finish('unknown');}catch{}return NextResponse.json({error:'The outcome could not be confirmed. Check the register before preparing any new action. This proposal cannot run again.'},{status:503});}
  return NextResponse.json({error:e instanceof MylaActionError?e.message:'Action unavailable. Nothing was executed.',errors:e instanceof MylaActionError?e.errors:undefined},{status:e instanceof MylaActionError?e.status:503});
 }
}

/** Read-only outcome recovery. Never retries a mutation or treats an existing
 * update target as proof that an uncertain update succeeded. */
export async function GET(_req:Request,{params}:{params:Promise<{org:string;id:string}>}){
 const {org,id}=await params;const a=await apiAuth(org);if(!a)return NextResponse.json({error:'Unauthorized'},{status:401});
 try{
  const {data:p,error}=await supabaseAdmin().from('myla_action_proposals').select('id,operation,resource,target_id,result_id,state,expires_at,approved_at,finished_at').eq('id',id).eq('organization_id',a.orgId).eq('requester_id',a.userId).maybeSingle();
  if(error||!p)throw new MylaActionError('Proposal unavailable.',404);
  await actionGuard(a,p.resource,p.operation);
  const recordId=p.result_id||(p.operation==='create'?p.id:p.target_id);
  const row=recordId?await getRecord(a.orgId,p.resource,recordId,await buildScope(a)):null;
  return NextResponse.json({state:p.state,expiresAt:p.expires_at,approvedAt:p.approved_at,finishedAt:p.finished_at,record:row?{href:mylaRecordLink(org,p.resource,row.id),number:row.number||'',title:row.title||''}:null,warning:['unknown','executing'].includes(p.state)?'Execution outcome is not confirmed. Inspect the record; do not submit a replacement blindly.':null},{headers:{'Cache-Control':'no-store'}});
 }catch(e){return NextResponse.json({error:e instanceof MylaActionError?e.message:'Could not check outcome.'},{status:e instanceof MylaActionError?e.status:503});}
}
