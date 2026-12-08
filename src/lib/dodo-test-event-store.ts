import { supabaseAdmin } from './supabase';
import type { VerifiedDodoPayment } from './dodo-payment-reconcile';
import type { PlanId } from './billing-plans';

export function dodoTestEventStore(organizationId: string) {
  return {
    async getAttempt(id: string) {
      const { data, error } = await supabaseAdmin().from('dodo_checkout_attempts').select('id,organization_id,environment,product_id,plan_id,state,subscription_id,checkout_session_id')
        .eq('id', id).eq('organization_id', organizationId).eq('environment','test').maybeSingle();
      if (error) throw new Error('Sandbox attempt lookup failed');
      return data ? { id: String(data.id), organizationId: String(data.organization_id), environment: data.environment as 'test' | 'live', productId: String(data.product_id), planId: data.plan_id as PlanId, state: String(data.state), subscriptionId: data.subscription_id as string | null, checkoutSessionId: data.checkout_session_id as string | null } : null;
    },
    async applyVerifiedPayment(p: VerifiedDodoPayment): Promise<'applied' | 'duplicate'> {
      if (p.environment !== 'test' || p.organizationId !== organizationId) throw new Error('Sandbox payment organization mismatch');
      const { data, error } = await supabaseAdmin().rpc('record_dodo_test_payment', {
        p_attempt:p.attemptId,p_payment:p.paymentId,p_subscription:p.subscriptionId,p_total:p.amountMinor,p_tax:p.taxMinor,p_start:p.periodStart,p_end:p.periodEnd,
      });
      if (error || !['applied','duplicate'].includes(data)) throw new Error('Sandbox payment recording failed');
      return data as 'applied' | 'duplicate';
    },
    async observeSubscription(p: {attemptId:string;subscriptionId:string;status:string;cancelAtPeriodEnd:boolean;nextBillingAt:string|null}) {
      const { data, error } = await supabaseAdmin().from('dodo_checkout_attempts')
        .update({ subscription_id:p.subscriptionId,provider_status:p.status,cancel_at_period_end:p.cancelAtPeriodEnd,next_billing_at:p.nextBillingAt,updated_at:new Date().toISOString() })
        .eq('id',p.attemptId).eq('organization_id',organizationId).eq('environment','test').in('state',['session_open','active'])
        .or(`subscription_id.is.null,subscription_id.eq.${p.subscriptionId}`).select('id').maybeSingle();
      if (error || !data) throw new Error('Sandbox subscription observation failed');
    },
  };
}
