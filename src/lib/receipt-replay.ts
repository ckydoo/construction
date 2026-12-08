import {supabaseAdmin} from './supabase';
/** Only lets a completed request reach the authoritative RPC replay checks.
 * Never returns success itself; RPC still compares actor and full payload.
 * Call after current role/tenant/row authorization, before rejecting changed balances.
 */
export async function receiptReplayExists(orgId:string,actorId:string,requestId:string,receiptId?:string):Promise<boolean>{
 const table=receiptId?'receipt_allocation_batches':'receipt_creation_requests';
 let q=supabaseAdmin().from(table).select(receiptId?'receipt_id,created_by':'receipt_id,actor_id').eq('organization_id',orgId).eq('request_id',requestId);
 if(receiptId)q=q.eq('receipt_id',receiptId);
 const {data,error}=await q.maybeSingle();
 if(error)throw new Error('Payment confirmation is unavailable. Please retry without changing the details.');
 return !!data && ('created_by' in data?data.created_by:data.actor_id)===actorId;
}
