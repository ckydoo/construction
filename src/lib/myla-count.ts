import {rowAllowed,type Scope} from './access';
import type {MylaResource} from './ask-myla';
/** Keyset pagination avoids the 200-row lookup window and offset truncation.
 * The database still applies RLS; explicit row scope is checked before counting.
 * Fail closed on errors or scan limits. No candidate/pre-scope totals returned. */
export async function countMylaRecords(sb:any,orgId:string,resource:MylaResource,scope:Scope):Promise<{complete:boolean;count?:number}>{
  let cursor:string|undefined,count=0;
  const deadline=Date.now()+15000;
  for(let page=0;page<20;page++){
    let query=sb.from('records').select('id,project_id,data').eq('organization_id',orgId).eq('resource',resource).is('deleted_at',null).order('id',{ascending:true}).limit(500);
    if(cursor)query=query.gt('id',cursor);
    const {data,error}=await query.abortSignal(AbortSignal.timeout(Math.max(1,deadline-Date.now())));
    if(error||!Array.isArray(data))throw new Error('Count unavailable');
    for(const r of data)if(rowAllowed(scope,resource,{...(r.data||{}),id:r.id,projectId:r.project_id}))count++;
    if(data.length<500)return {complete:true,count};
    const next=data[data.length-1]?.id;
    if(typeof next!=='string'||next===cursor)throw new Error('Count pagination unavailable');
    cursor=next;
    if(Date.now()>=deadline)break;
  }
  return {complete:false};
}
