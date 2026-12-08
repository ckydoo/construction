import {reconcileDodoPayment} from './dodo-payment-reconcile';
import type {DodoInboxEvent} from './dodo-webhook-inbox';

type ReconcileDeps=Omit<Parameters<typeof reconcileDodoPayment>[0],'environment'|'paymentId'>;
type ObserveStore=ReconcileDeps['store'] & {observeSubscription:(p:{organizationId:string;attemptId:string;subscriptionId:string;productId:string;status:string;cancelAtPeriodEnd:boolean;nextBillingAt:string|null})=>Promise<void>};
const events=new Set(['subscription.active','subscription.updated','subscription.past_due','subscription.on_hold','subscription.paused','subscription.unpaused','subscription.renewed','subscription.cancelled','subscription.failed','subscription.expired']);
const statuses=new Set(['pending','active','on_hold','past_due','paused','cancelled','failed','expired']);
const id=(v:unknown,prefix:string):v is string=>typeof v==='string' && new RegExp(`^${prefix}_[A-Za-z0-9_-]{1,190}$`).test(v);
/** Successful payment is verified independently; subscription state never
 * grants access. Provider state is fetched, not trusted from the event body. */
export async function processDodoLiveEvent(event:DodoInboxEvent,deps:{provider:ReconcileDeps['provider'];store:ObserveStore}):Promise<void> {
 if(event.environment!=='live')throw Error('Dodo environment mismatch');
 const raw=event.payload.data;const data=raw && typeof raw==='object' && !Array.isArray(raw)?raw as Record<string,unknown>:{};
 if(event.event_type==='payment.succeeded'){
  if(!id(data.payment_id,'pay'))throw Error('Invalid Dodo payment');
  await reconcileDodoPayment({environment:'live',paymentId:data.payment_id,...deps});return;
 }
 let subscriptionId:unknown=data.subscription_id;
 if(event.event_type==='payment.failed') {
  if(!id(data.payment_id,'pay'))throw Error('Invalid failed Dodo payment');
  const payment=await deps.provider.payment(data.payment_id);
  if(payment?.payment_id!==data.payment_id || payment?.status!=='failed' || !id(payment?.subscription_id,'sub'))
    throw Error('Dodo failed payment is not yet confirmed');
  subscriptionId=payment.subscription_id;
 } else if(!events.has(event.event_type)) throw Error('Unsupported live Dodo event');
 if(!id(subscriptionId,'sub'))throw Error('Invalid Dodo subscription');
 const s=await deps.provider.subscription(subscriptionId);
 if(event.event_type==='payment.failed' && !['past_due','on_hold','failed','cancelled','expired'].includes(s?.status))
   throw Error('Dodo subscription failure is not yet confirmed');
 const attemptId=s?.metadata?.myla_attempt_id;
 if(typeof attemptId!=='string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(attemptId)
   || s?.subscription_id!==subscriptionId || !id(s?.product_id,'pdt') || !statuses.has(s.status)
   || typeof s.cancel_at_next_billing_date!=='boolean' || s.quantity!==1 || s.on_demand!==false
   || s.payment_frequency_count!==1 || s.payment_frequency_interval!=='Month')throw Error('Invalid Dodo subscription');
 const a=await deps.store.getAttempt(attemptId);
 if(!a || a.environment!=='live' || !['session_open','active'].includes(a.state) || a.productId!==s.product_id
   || a.subscriptionId!==s.subscription_id)throw Error('Dodo subscription binding failed');
 let next:string|null=null;
 if(s.next_billing_date!=null){const t=Date.parse(s.next_billing_date);if(!Number.isFinite(t))throw Error('Invalid billing date');next=new Date(t).toISOString();}
 await deps.store.observeSubscription({organizationId:a.organizationId,attemptId,subscriptionId:s.subscription_id,productId:s.product_id,status:s.status,cancelAtPeriodEnd:s.cancel_at_next_billing_date,nextBillingAt:next});
}
