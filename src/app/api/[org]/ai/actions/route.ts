import {randomUUID} from 'node:crypto';
import {NextResponse} from 'next/server';
import {apiAuth} from '@/lib/auth';
import {supabaseAdmin} from '@/lib/supabase';
import {prepareMylaAction,MylaActionError} from '@/lib/myla-actions';
import {linkProposal} from '@/lib/myla-chats';
import {logActivity} from '@/lib/records';
export async function POST(req:Request,{params}:{params:Promise<{org:string}>}){
 const a=await apiAuth((await params).org);if(!a)return NextResponse.json({error:'Unauthorized'},{status:401});
 try{
  const text=await req.text();if(text.length>64000)return NextResponse.json({error:'Proposal too large.'},{status:413});
  const input=JSON.parse(text),prepared=await prepareMylaAction(a,input);
  const id=randomUUID(),expiresAt=new Date(Date.now()+10*60*1000).toISOString();
  const {error}=await supabaseAdmin().from('myla_action_proposals').insert({id,organization_id:a.orgId,requester_id:a.userId,operation:prepared.operation,resource:prepared.resource,target_id:prepared.targetId,expected_updated_at:prepared.expectedUpdatedAt,payload:prepared.payload,review:prepared.review,expires_at:expiresAt});
  if(error)throw new Error('Proposal storage unavailable');
  await logActivity(a.orgId,a.userId,a.name,'AI_PROPOSE',prepared.resource,`Prepared ${prepared.operation} proposal ${id}`);
  await linkProposal(input.turnId,id);
  return NextResponse.json({proposal:{id,expiresAt,...prepared.review}},{headers:{'Cache-Control':'no-store'}});
 }catch(e){return NextResponse.json({error:e instanceof MylaActionError?e.message:'Could not prepare a proposal. Nothing changed.',errors:e instanceof MylaActionError?e.errors:undefined},{status:e instanceof MylaActionError?e.status:503});}
}
