/* Reconcile a signed payment notification against authenticated Dodo API reads.
 * No webhook payload or browser redirect can by itself settle an invoice. The
 * store must commit its validation, deduplication and state changes atomically. */
import { isPlanId, planAmountMinor, type PlanId } from './billing-plans';

type Attempt = { id: string; organizationId: string; environment: 'test' | 'live'; productId: string; planId: PlanId; state: string; subscriptionId: string | null; checkoutSessionId: string | null };
type Provider = { payment: (id: string) => Promise<any>; subscription: (id: string) => Promise<any> };
export type VerifiedDodoPayment = {
  environment: 'test' | 'live'; attemptId: string; organizationId: string; paymentId: string; subscriptionId: string;
  productId: string; planId: PlanId; amountMinor: number; taxMinor: number; periodStart: string; periodEnd: string;
};
type Store = {
  getAttempt: (id: string) => Promise<Attempt | null>;
  // Must recheck attempt/organization/plan, period and existing payment under
  // DB locks, and commit payment, invoice, subscription and dedupe atomically.
  applyVerifiedPayment: (payment: VerifiedDodoPayment) => Promise<'applied' | 'duplicate'>;
};
const resourceId = (value: unknown, prefix: string): value is string => typeof value === 'string' && new RegExp(`^${prefix}_[A-Za-z0-9_-]{1,190}$`).test(value);
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);

export async function reconcileDodoPayment(input: {
  environment: 'test' | 'live'; paymentId: string; provider: Provider; store: Store;
}): Promise<'applied' | 'duplicate'> {
  if (!resourceId(input.paymentId, 'pay')) throw new Error('Invalid Dodo payment ID');
  const payment = await input.provider.payment(input.paymentId);
  if (!payment || payment.payment_id !== input.paymentId || payment.status !== 'succeeded' || payment.currency !== 'USD' ||
      payment.is_multi_subscription !== false || payment.is_update_payment_method !== false || payment.refund_status !== null ||
      !resourceId(payment.subscription_id, 'sub') || !Array.isArray(payment.subscription_ids) ||
      payment.subscription_ids.length !== 1 || payment.subscription_ids[0] !== payment.subscription_id ||
      !Number.isSafeInteger(payment.total_amount) || !Number.isSafeInteger(payment.tax) || payment.tax < 0 || payment.total_amount <= payment.tax) {
    throw new Error('Dodo payment cannot be safely reconciled');
  }
  const subscription = await input.provider.subscription(payment.subscription_id);
  const attemptId = subscription?.metadata?.myla_attempt_id;
  if (!uuid(attemptId) || subscription?.subscription_id !== payment.subscription_id ||
      !resourceId(subscription?.product_id, 'pdt') || subscription?.quantity !== 1 || subscription?.on_demand !== false ||
      subscription?.payment_frequency_count !== 1 || subscription?.payment_frequency_interval !== 'Month') {
    throw new Error('Dodo subscription cannot be safely reconciled');
  }
  const attempt = await input.store.getAttempt(attemptId);
  if (!attempt || attempt.id !== attemptId || attempt.environment !== input.environment || !attempt.organizationId ||
      !isPlanId(attempt.planId) || attempt.productId !== subscription.product_id ||
      !['session_open', 'active'].includes(attempt.state) ||
      (attempt.subscriptionId !== null && attempt.subscriptionId !== payment.subscription_id) ||
      (attempt.subscriptionId === null && (!attempt.checkoutSessionId || payment.checkout_session_id !== attempt.checkoutSessionId)) ||
      payment.total_amount - payment.tax !== planAmountMinor(attempt.planId)) {
    throw new Error('Dodo payment does not match its authorized checkout');
  }
  // Use the payment's service period, not the subscription's latest period:
  // delayed events can arrive after the provider has already renewed again.
  const periods = payment.service_periods;
  if (!Array.isArray(periods) || periods.length !== 1 || periods[0]?.subscription_id !== payment.subscription_id ||
      typeof periods[0]?.starts_at !== 'string' || typeof periods[0]?.ends_at !== 'string') {
    throw new Error('Dodo payment period is unavailable');
  }
  const start = Date.parse(periods[0].starts_at), end = Date.parse(periods[0].ends_at);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new Error('Dodo payment period is invalid');
  return input.store.applyVerifiedPayment({ environment: input.environment, attemptId, organizationId: attempt.organizationId,
    paymentId: input.paymentId, subscriptionId: payment.subscription_id, productId: attempt.productId, planId: attempt.planId,
    amountMinor: payment.total_amount, taxMinor: payment.tax, periodStart: new Date(start).toISOString(), periodEnd: new Date(end).toISOString() });
}
