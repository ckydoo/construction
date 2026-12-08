import {randomUUID} from 'node:crypto';
import {supabaseAdmin} from './supabase';

type Gateway='paynow'|'dpo'|'mock'|'dodo';
/** A guard remains unresolved after success or an ambiguous failure. No retry,
 * switch or release is safe without provider-specific reconciliation. */
export async function runGuardedBillingCheckout<T>(input:{organizationId:string;invoiceId:string;gateway:Gateway;create:()=>Promise<T>}):Promise<T> {
 const id=randomUUID();
 const {error}=await supabaseAdmin().rpc('reserve_billing_checkout',{p_id:id,p_org:input.organizationId,p_invoice:input.invoiceId,p_gateway:input.gateway});
 if(error) throw Object.assign(new Error('A previous payment attempt or mandate needs reconciliation before checkout.'),{status:409});
 try {
  const result=await input.create();
  const transition=await supabaseAdmin().rpc('mark_billing_checkout',{p_id:id,p_version:0,p_state:'open'});
  if(transition.error || transition.data!==1) throw new Error('Could not record checkout');
  return result;
 } catch {
  // If marking failed or a provider response was lost, preserve the guard even
  // if the best-effort state update fails. No second external call is made.
  try {await supabaseAdmin().rpc('mark_billing_checkout',{p_id:id,p_version:0,p_state:'unknown'});} catch { /* opening remains blocked */ }
  throw Object.assign(new Error('The payment attempt needs reconciliation before trying again.'),{status:503});
 }
}
