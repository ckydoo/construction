/* Server-side only: no browser assertions or scheduled cancellations can release
 * a live recurring mandate. Provider reads must be authenticated and exhaustive;
 * if pagination, payment state or local claims are ambiguous, retain the fence. */
type Attempt={id:string;organizationId:string;guardId:string;productId:string;subscriptionId:string};
type Provider={subscription:(id:string)=>Promise<any>;listSubscriptionPayments:(id:string)=>Promise<unknown[]>};
type Store={resolve:(input:{organizationId:string;guardId:string;attemptId:string;subscriptionId:string;status:'cancelled'|'expired';successfulPayments:string[]})=>Promise<'resolved'|'duplicate'>};
export async function reconcileDodoGuard(a:Attempt,provider:Provider,store:Store):Promise<'resolved'|'duplicate'> {
 const valid=(s:any)=>s?.subscription_id===a.subscriptionId && s?.product_id===a.productId &&
   s?.metadata?.myla_attempt_id===a.id && ['cancelled','expired'].includes(s.status);
 const first=await provider.subscription(a.subscriptionId);
 if(!valid(first))throw Error('Dodo mandate has not been confirmed ended');
 const payments=await provider.listSubscriptionPayments(a.subscriptionId);
 if(!Array.isArray(payments) || payments.length===0)throw Error('Dodo payments need manual reconciliation');
 const ids=new Set<string>(),successful:string[]=[];
 for(const raw of payments){
  const p=raw as any;
  if(!p || typeof p.payment_id!=='string' || !/^pay_[A-Za-z0-9_-]{1,190}$/.test(p.payment_id) ||
    p.subscription_id!==a.subscriptionId || ids.has(p.payment_id) || p.refund_status != null || p.dispute_status != null ||
    !['succeeded','failed','cancelled'].includes(p.status))
    throw Error('Dodo payments need reconciliation');
  ids.add(p.payment_id);if(p.status==='succeeded')successful.push(p.payment_id);
 }
 const second=await provider.subscription(a.subscriptionId);
 if(!valid(second) || first.status!==second.status)throw Error('Dodo mandate state changed during reconciliation');
 return store.resolve({organizationId:a.organizationId,guardId:a.guardId,attemptId:a.id,subscriptionId:a.subscriptionId,status:second.status,successfulPayments:successful.sort()});
}
