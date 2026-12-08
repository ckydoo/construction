/* A conservative gate for reconciling an already-bound recurring payment.
 * Inputs must be retrieved directly from Dodo, never from a browser redirect or
 * webhook payload. A true result is necessary but not sufficient for settlement:
 * the caller must also enforce durable uniqueness and atomic invoice updates. */
export function matchesDodoRecurringPayment(input: {
  payment: unknown;
  subscription: unknown;
  expected: {
    paymentId: string;
    subscriptionId: string;
    productId: string;
    amountMinor: number;
    periodStart: string;
    periodEnd: string;
  };
}): boolean {
  const p = input.payment as Record<string, unknown> | null;
  const s = input.subscription as Record<string, unknown> | null;
  const e = input.expected;
  if (!p || typeof p !== 'object' || !s || typeof s !== 'object') return false;
  if (!e.paymentId || !e.subscriptionId || !e.productId || !Number.isSafeInteger(e.amountMinor) || e.amountMinor <= 0) return false;
  if (p.payment_id !== e.paymentId || p.subscription_id !== e.subscriptionId || p.status !== 'succeeded' ||
      p.currency !== 'USD' || p.total_amount !== e.amountMinor || p.refund_status !== null ||
      p.is_update_payment_method !== false || p.is_multi_subscription !== false) return false;
  if (!Array.isArray(p.subscription_ids) || p.subscription_ids.length !== 1 || p.subscription_ids[0] !== e.subscriptionId) return false;
  if (s.subscription_id !== e.subscriptionId || s.product_id !== e.productId || s.quantity !== 1 ||
      s.payment_frequency_count !== 1 || s.payment_frequency_interval !== 'Month' || s.on_demand !== false) return false;
  const start = Date.parse(e.periodStart), end = Date.parse(e.periodEnd);
  const providerStart = typeof s.previous_billing_date === 'string' ? Date.parse(s.previous_billing_date) : NaN;
  const providerEnd = typeof s.next_billing_date === 'string' ? Date.parse(s.next_billing_date) : NaN;
  return Number.isFinite(start) && Number.isFinite(end) && start < end && start === providerStart && end === providerEnd;
}
