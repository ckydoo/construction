/* Real-billing adapter. Deliberately not connected to a webhook or checkout.
 * The feature gate defaults off; do not enable before all gateways participate
 * in durable checkout fencing and the migrations and provider lifecycle are
 * independently verified. Provider facts must come from authenticated API
 * reads via reconcileDodoPayment, never directly from a webhook payload. */
import { supabaseAdmin } from './supabase';
import type { VerifiedDodoPayment } from './dodo-payment-reconcile';
import type { PlanId } from './billing-plans';

function assertLiveBillingEnabled(): void {
  if (process.env.DODO_LIVE_BILLING_ENABLED !== 'true' || process.env.BILLING_ATOMIC_SETTLEMENT_ENABLED !== 'true' || process.env.BILLING_RAIL_GUARD_ENABLED !== 'true') {
    throw new Error('Dodo live billing is disabled');
  }
}
export function dodoLiveBillingStore() {
  return {
    async getAttempt(id: string) {
      assertLiveBillingEnabled();
      const {data,error}=await supabaseAdmin().from('dodo_checkout_attempts')
        .select('id,organization_id,environment,product_id,plan_id,state,subscription_id,checkout_session_id')
        .eq('id',id).eq('environment','live').maybeSingle();
      if (error) throw new Error('Dodo live attempt lookup failed');
      return data ? {id:String(data.id),organizationId:String(data.organization_id),environment:data.environment as 'live',
        productId:String(data.product_id),planId:data.plan_id as PlanId,state:String(data.state),
        subscriptionId:data.subscription_id as string|null,checkoutSessionId:data.checkout_session_id as string|null} : null;
    },
    async observeSubscription(p:{organizationId:string;attemptId:string;subscriptionId:string;productId:string;status:string;cancelAtPeriodEnd:boolean;nextBillingAt:string|null}):Promise<void> {
      assertLiveBillingEnabled();
      const {data,error}=await supabaseAdmin().rpc('observe_verified_dodo_subscription',{
        p_org:p.organizationId,p_attempt:p.attemptId,p_subscription:p.subscriptionId,p_product:p.productId,
        p_status:p.status,p_cancel_at_period_end:p.cancelAtPeriodEnd,p_next_billing_at:p.nextBillingAt,
      });
      if(error || data!=='observed') throw new Error('Dodo subscription needs reconciliation');
    },
    async applyVerifiedPayment(p: VerifiedDodoPayment): Promise<'applied'|'duplicate'> {
      assertLiveBillingEnabled();
      if (p.environment !== 'live') throw new Error('Dodo environment mismatch');
      const {data,error}=await supabaseAdmin().rpc('settle_verified_dodo_payment',{
        p_org:p.organizationId,p_attempt:p.attemptId,p_payment:p.paymentId,p_subscription:p.subscriptionId,
        p_product:p.productId,p_plan:p.planId,p_start:p.periodStart,p_end:p.periodEnd,p_total:p.amountMinor,p_tax:p.taxMinor,
      });
      if (error || (data!=='applied' && data!=='duplicate')) throw new Error('Dodo payment needs reconciliation');
      return data as 'applied'|'duplicate';
    },
  };
}
