/* Cancellation is never assumed on an HTTP success alone. The provider is read
 * again, and a scheduled cancellation remains fenced until it takes effect. */
type Attempt={id:string;organizationId:string;productId:string;subscriptionId:string};
type Provider={subscription:(id:string)=>Promise<any>;cancelAtPeriodEnd:(id:string)=>Promise<unknown>};
type Store={observeSubscription:(p:{organizationId:string;attemptId:string;subscriptionId:string;productId:string;status:string;cancelAtPeriodEnd:boolean;nextBillingAt:string|null})=>Promise<void>};
export async function cancelDodoAtPeriodEnd(a:Attempt,provider:Provider,store:Store):Promise<void>{
 const valid=(s:any)=>s?.subscription_id===a.subscriptionId && s?.product_id===a.productId && s?.metadata?.myla_attempt_id===a.id &&
   typeof s.cancel_at_next_billing_date==='boolean' && ['active','past_due','on_hold','paused','cancelled','expired'].includes(s.status);
 let s=await provider.subscription(a.subscriptionId);
 if(!valid(s))throw Error('Dodo subscription identity could not be verified');
 if(!s.cancel_at_next_billing_date && !['cancelled','expired'].includes(s.status)){
  // No automatic retry: a timeout may mean the provider accepted the request.
  await provider.cancelAtPeriodEnd(a.subscriptionId);
  s=await provider.subscription(a.subscriptionId);
 }
 if(!valid(s) || (!s.cancel_at_next_billing_date && !['cancelled','expired'].includes(s.status)))throw Error('Dodo cancellation is unconfirmed');
 let next:string|null=null;
 if(s.next_billing_date!=null){const t=Date.parse(s.next_billing_date);if(!Number.isFinite(t))throw Error('Invalid Dodo billing date');next=new Date(t).toISOString();}
 await store.observeSubscription({organizationId:a.organizationId,attemptId:a.id,subscriptionId:a.subscriptionId,productId:a.productId,status:s.status,cancelAtPeriodEnd:s.cancel_at_next_billing_date,nextBillingAt:next});
}
