/* Sandbox-only webhook processor. It records provider observations in test
 * tables and NEVER mutates real invoices, subscriptions or entitlements. */
import { reconcileDodoPayment, type VerifiedDodoPayment } from './dodo-payment-reconcile';
import type { DodoInboxEvent } from './dodo-webhook-inbox';
import type { PlanId } from './billing-plans';

type Attempt = { id: string; organizationId: string; environment: 'test' | 'live'; productId: string; planId: PlanId; state: string; subscriptionId: string | null; checkoutSessionId: string | null };
type Store = {
  getAttempt: (id: string) => Promise<Attempt | null>;
  applyVerifiedPayment: (p: VerifiedDodoPayment) => Promise<'applied' | 'duplicate'>;
  observeSubscription: (input: { attemptId: string; subscriptionId: string; status: string; cancelAtPeriodEnd: boolean; nextBillingAt: string | null }) => Promise<void>;
};
type Provider = { payment: (id: string) => Promise<any>; subscription: (id: string) => Promise<any> };
const safeId = (v: unknown, prefix: string): v is string => typeof v === 'string' && new RegExp(`^${prefix}_[A-Za-z0-9_-]{1,190}$`).test(v);
const events = new Set(['subscription.active','subscription.updated','subscription.past_due','subscription.on_hold','subscription.paused','subscription.unpaused','subscription.renewed','subscription.cancelled','subscription.failed','subscription.expired']);
const statuses = new Set(['pending','active','on_hold','past_due','paused','cancelled','failed','expired']);

export async function processDodoTestEvent(event: DodoInboxEvent, deps: { provider: Provider; store: Store; allowedOrganizationId: string }): Promise<void> {
  if (event.environment !== 'test' || !deps.allowedOrganizationId) throw new Error('Sandbox is not configured');
  const data = event.payload.data && typeof event.payload.data === 'object' ? event.payload.data as Record<string, unknown> : {};
  const guardedStore: Store = { ...deps.store, getAttempt: async id => {
    const attempt = await deps.store.getAttempt(id);
    return attempt?.environment === 'test' && attempt.organizationId === deps.allowedOrganizationId ? attempt : null;
  } };
  if (event.event_type === 'payment.succeeded') {
    if (!safeId(data.payment_id, 'pay')) throw new Error('Missing payment');
    await reconcileDodoPayment({ environment: 'test', paymentId: data.payment_id, provider: deps.provider, store: guardedStore });
    return;
  }
  if (!events.has(event.event_type) || !safeId(data.subscription_id, 'sub')) throw new Error('Unsupported sandbox event');
  // Read current provider state, not the potentially delayed event snapshot.
  const s = await deps.provider.subscription(data.subscription_id);
  const attemptId = s?.metadata?.myla_attempt_id;
  if (typeof attemptId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(attemptId) ||
      s?.subscription_id !== data.subscription_id || !safeId(s?.product_id, 'pdt') || !statuses.has(s.status) ||
      typeof s.cancel_at_next_billing_date !== 'boolean' || s.quantity !== 1 || s.on_demand !== false ||
      s.payment_frequency_count !== 1 || s.payment_frequency_interval !== 'Month') throw new Error('Invalid sandbox subscription');
  const attempt = await guardedStore.getAttempt(attemptId);
  if (!attempt || !['session_open','active'].includes(attempt.state) || attempt.productId !== s.product_id ||
      (attempt.subscriptionId !== null && attempt.subscriptionId !== s.subscription_id)) throw new Error('Sandbox subscription binding failed');
  let nextBillingAt: string | null = null;
  if (s.next_billing_date != null) {
    const date = Date.parse(s.next_billing_date);
    if (!Number.isFinite(date)) throw new Error('Invalid sandbox billing date');
    nextBillingAt = new Date(date).toISOString();
  }
  await deps.store.observeSubscription({ attemptId, subscriptionId: s.subscription_id, status: s.status,
    cancelAtPeriodEnd: s.cancel_at_next_billing_date, nextBillingAt });
}
