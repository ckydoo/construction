import {rowAllowed,type Scope} from './access';
import {escapeLikeLiteral} from './myla-conversation';
/** Candidate IDs are database-sourced. Never resolve duplicates by picking the
 * first match. Partial scans are labelled and never auto-selected. */
export async function resolveMylaTargets(sb:any,orgId:string,resource:string,query:string,scope:Scope){
 if(!query)return {candidates:[],complete:true};
 const {data,error}=await sb.from('records').select('id,title,number,status,project_id,data,updated_at').eq('organization_id',orgId).eq('resource',resource).is('deleted_at',null).ilike('search_text',`%${escapeLikeLiteral(query)}%`).order('id',{ascending:true}).limit(51).abortSignal(AbortSignal.timeout(10000));
 if(error||!Array.isArray(data))throw new Error('Target search unavailable');
 const visible=data.slice(0,50).filter(r=>rowAllowed(scope,resource,{...r.data,id:r.id,projectId:r.project_id}));
 return {candidates:visible.slice(0,10).map(r=>({id:r.id,title:String(r.title||r.number||'Untitled'),number:String(r.number||''),status:String(r.status||'')})),complete:data.length<=50&&visible.length<=10};
}
