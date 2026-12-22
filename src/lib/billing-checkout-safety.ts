/** Local invoice cancellation does not invalidate a provider checkout link.
 * Do not reissue a subscription invoice on a different rail once an external
 * session or token has been recorded. This check is not a concurrency lock:
 * ambiguous creates and concurrent requests need durable rail reservations. */
export function hasProviderCheckout(invoice: {
  hosted_url?: string | null;
  poll_url?: string | null;
  gateway_reference?: string | null;
  metadata?: Record<string, any> | null;
}): boolean {
  return Boolean(invoice.hosted_url || invoice.poll_url || invoice.gateway_reference || invoice.metadata?.dpo?.transactionToken);
}

export const CHECKOUT_SWITCH_BLOCKED = 'An existing payment checkout may still be payable. Contact support to reconcile it before switching payment methods.';

/** Until something is paid, the customer may pay for any package. Afterwards a
 * plan change needs proration or a new period, so it uses the change flow. */
export function canChoosePlan(sub: {
  status: string; gateway?: string | null; pending_plan_id?: string | null; metadata?: Record<string, any> | null;
} | null | undefined): boolean {
  if (!sub || sub.pending_plan_id || sub.metadata?.outstandingPlanAdjustmentId) return false;
  if (sub.gateway === 'dodo' && sub.metadata?.dodoMandate === 'active') return false;
  if (sub.status === 'trialing') return !sub.metadata?.prepaidThrough;
  return ['grace', 'past_due', 'locked', 'cancelled', 'switch_pending'].includes(sub.status);
}
export const PLAN_CHOICE_CLOSED = 'This package cannot be paid for right now. Use the upgrade or downgrade button in Billing instead.';

type PayableInvoice = {
  id: string; status: string; period_start: string; period_end: string;
  metadata?: Record<string, any> | null;
};

/** An unpaid invoice stays payable after a decline or the end of grace; paying
 * it is how a locked workspace is restored. A failed invoice is excluded once
 * another paid or open invoice covers any part of the same period. */
export function invoiceIsPayable(invoice: PayableInvoice, all: PayableInvoice[]): boolean {
  if (invoice.status === 'pending') return true;
  if (invoice.status !== 'failed') return false;
  if (invoice.metadata?.invoiceKind === 'plan_adjustment') return true;
  const start = new Date(invoice.period_start).getTime();
  const end = new Date(invoice.period_end).getTime();
  return !all.some(other => other.id !== invoice.id
    && ['pending', 'paid'].includes(other.status)
    && other.metadata?.invoiceKind !== 'plan_adjustment'
    && new Date(other.period_start).getTime() < end
    && new Date(other.period_end).getTime() > start);
}
