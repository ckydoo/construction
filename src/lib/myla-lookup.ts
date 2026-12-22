import type {SupabaseClient} from '@supabase/supabase-js';
import {rowAllowed} from './access';
import {mylaLinkedField,mylaRecordSummary} from './myla-evidence';
import {mylaRecordLink,type MylaRecord,type MylaResource} from './ask-myla';
import {statusLabel} from './labels';

export const MYLA_ROW='id,title,number,status,project_id,data';
type Row={id:string;title:string|null;number:string|null;status:string|null;project_id:string|null;data:any};
type Reader={sb:SupabaseClient;orgId:string;org:string;scope:any;config:any;allowed:MylaResource[]};
export const mayShow=(scope:any,resource:MylaResource,r:Row)=>rowAllowed(scope,resource,{...(r.data||{}),id:r.id,projectId:r.project_id});

/** Turns rows the reader may already see into the lines an answer shows. The
 * linked client, job or supplier is named under the same permissions. */
export async function describeRows({sb,orgId,org,scope,config,allowed}:Reader,resource:MylaResource,rows:Row[],status:boolean,step?:(text:string)=>void):Promise<MylaRecord[]>{
  const link=mylaLinkedField(resource,config),names=new Map<string,string>();
  const ids=link&&allowed.includes(link.resource)?[...new Set(rows.map(r=>String(r.data?.[link.key]||'')).filter(Boolean))]:[];
  if(link&&ids.length){
    step?.('Adding related names');
    const {data:linked}=await sb.from('records').select('id,title,project_id,data').eq('organization_id',orgId).eq('resource',link.resource).is('deleted_at',null).in('id',ids).abortSignal(AbortSignal.timeout(10000));
    for(const r of (linked||[]) as Row[])if(mayShow(scope,link.resource,r))names.set(r.id,String(r.title||''));
  }
  const mixed=status||new Set(rows.map(r=>r.status)).size>1;
  return rows.map(r=>{
    const {when,amount}=mylaRecordSummary(resource,{...r.data,status:r.status},config);
    return {id:r.id,title:String(r.title||r.number||'Untitled').slice(0,240),detail:[link&&names.get(String(r.data?.[link.key]||'')),r.number,when,(mixed||r.status==='PARTIALLY_PAID')&&r.status&&statusLabel(r.status)].filter(Boolean).join(' · '),amount,href:mylaRecordLink(org,resource,r.id)};
  });
}
