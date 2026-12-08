import { supabaseAdmin } from './supabase';
import type { PlanId } from './billing-plans';

/** Service-role adapter for test attempts only. Must be used after authorization;
 * never grant this table or these operations directly to browser clients. */
export function dodoTestCheckoutStore() {
  return {
    async reserve(input: { organizationId: string; productId: string; planId: PlanId }) {
      const { data, error } = await supabaseAdmin().from('dodo_checkout_attempts').insert({
        organization_id: input.organizationId, product_id: input.productId, plan_id: input.planId, environment: 'test', state: 'reserved',
      }).select('id,organization_id,product_id,plan_id').single();
      if (error || !data) throw new Error(error?.code === '23505' ? 'A Dodo checkout is already open or awaiting reconciliation' : 'Could not reserve Dodo checkout');
      return { id: String(data.id), organizationId: String(data.organization_id), productId: String(data.product_id), planId: data.plan_id as PlanId };
    },
    async openSession(id: string, sessionId: string) {
      const { data, error } = await supabaseAdmin().from('dodo_checkout_attempts')
        .update({ state: 'session_open', checkout_session_id: sessionId, updated_at: new Date().toISOString() })
        .eq('id', id).eq('environment', 'test').eq('state', 'reserved').select('id').maybeSingle();
      if (error || !data) throw new Error('Could not record Dodo checkout session');
    },
    async markUnknown(id: string) {
      const { error } = await supabaseAdmin().from('dodo_checkout_attempts')
        .update({ state: 'unknown', updated_at: new Date().toISOString() })
        .eq('id', id).eq('environment', 'test').eq('state', 'reserved');
      if (error) throw new Error('Could not record uncertain checkout');
    },
  };
}
