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
