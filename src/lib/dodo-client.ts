/* Dodo Payments API transport for real subscriptions. Requests are never
 * retried here: after a timeout Dodo may still have accepted the change, so
 * callers re-read the subscription instead of repeating it. */
import type { DodoEnvironment } from './dodo-live-config';

export class DodoRequestError extends Error {
  /** `rejected` means Dodo answered and refused; otherwise the outcome is unknown. */
  constructor(message: string, readonly rejected: boolean, readonly status?: number) { super(message); }
}

export function dodoId(value: unknown, prefix: 'pay' | 'sub' | 'pdt' | 'cks'): value is string {
  return typeof value === 'string' && new RegExp(`^${prefix}_[A-Za-z0-9_-]{1,190}$`).test(value);
}

function dodoUrl(value: unknown): string {
  let url: URL | null = null;
  try { url = new URL(String(value)); } catch { /* handled below */ }
  if (!url || url.protocol !== 'https:' || !url.hostname.endsWith('.dodopayments.com') || url.port || url.username || url.password)
    throw new DodoRequestError('Dodo returned an unexpected payment page', false);
  return url.toString();
}

export function createDodoClient(config: { environment: DodoEnvironment; apiKey: string; fetcher?: typeof fetch }) {
  if (!config.apiKey.startsWith(`dodo_${config.environment}_`)) throw new Error('Dodo key does not match the selected environment');
  const base = `https://${config.environment}.dodopayments.com`;
  const fetcher = config.fetcher || fetch;

  async function request(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<any> {
    let response: Response;
    try {
      response = await fetcher(`${base}${path}`, {
        method, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${config.apiKey}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch { throw new DodoRequestError('Dodo did not respond', false); }
    if (!response.ok) throw new DodoRequestError(`Dodo refused the request (${response.status})`, response.status < 500, response.status);
    if (method !== 'GET' && response.status === 204) return null;
    const text = await response.text().catch(() => { throw new DodoRequestError('Dodo response was cut off', false); });
    if (!text && method !== 'GET') return null;
    try { return JSON.parse(text); } catch { throw new DodoRequestError('Dodo response was not readable', false); }
  }
  function id(value: string, prefix: 'pay' | 'sub' | 'pdt'): string {
    if (!dodoId(value, prefix)) throw new Error('Invalid Dodo resource ID');
    return value;
  }
  /** Read every page; a partial list must never look complete. */
  async function list(path: string, query: Record<string, string>): Promise<any[]> {
    const all: any[] = [];
    for (let page = 0; page < 50; page++) {
      const result = await request('GET', `${path}?${new URLSearchParams({ ...query, page_size: '100', page_number: String(page) })}`);
      if (!Array.isArray(result?.items)) throw new DodoRequestError('Dodo list was not readable', false);
      all.push(...result.items);
      if (result.items.length < 100) return all;
    }
    throw new Error('Dodo list is too long to read safely');
  }

  return {
    product: (productId: string) => request('GET', `/products/${id(productId, 'pdt')}`),
    payment: (paymentId: string) => request('GET', `/payments/${id(paymentId, 'pay')}`),
    subscription: (subscriptionId: string) => request('GET', `/subscriptions/${id(subscriptionId, 'sub')}`),
    subscriptionPayments: (subscriptionId: string) => list('/payments', { subscription_id: id(subscriptionId, 'sub') }),
    subscriptionsSince: (since: Date) => list('/subscriptions', { created_at_gte: since.toISOString() }),
    async checkout(input: { productId: string; attemptId: string; email: string; name: string; returnUrl: string; cancelUrl: string; trialDays: number }) {
      const result = await request('POST', '/checkouts', {
        product_cart: [{ product_id: id(input.productId, 'pdt'), quantity: 1 }],
        customer: { email: input.email, name: input.name },
        billing_currency: 'USD',
        // MYLA verifies the exact plan price, so codes made in Dodo cannot apply.
        feature_flags: { allow_discount_code: false },
        ...(input.trialDays > 0 ? { subscription_data: { trial_period_days: input.trialDays } } : {}),
        metadata: { myla_attempt_id: input.attemptId },
        return_url: input.returnUrl, cancel_url: input.cancelUrl,
      });
      if (!dodoId(result?.session_id, 'cks')) throw new DodoRequestError('Dodo checkout response was not readable', false);
      return { sessionId: result.session_id as string, url: dodoUrl(result.checkout_url) };
    },
    setCancelAtPeriodEnd: (subscriptionId: string, cancel: boolean) =>
      request('PATCH', `/subscriptions/${id(subscriptionId, 'sub')}`, { cancel_at_next_billing_date: cancel }),
    setNextBillingDate: (subscriptionId: string, at: string) =>
      request('PATCH', `/subscriptions/${id(subscriptionId, 'sub')}`, { next_billing_date: at }),
    /** Upgrades charge the difference for the days left and keep the billing
     * date. Downgrades wait for the next billing date. */
    changePlan: (subscriptionId: string, productId: string, direction: 'upgrade' | 'downgrade') =>
      request('POST', `/subscriptions/${id(subscriptionId, 'sub')}/change-plan`, {
        product_id: id(productId, 'pdt'), quantity: 1, on_payment_failure: 'prevent_change',
        ...(direction === 'upgrade'
          ? { proration_billing_mode: 'prorated_immediately_keep_cycle', effective_at: 'immediately' }
          : { proration_billing_mode: 'full_immediately', effective_at: 'next_billing_date' }),
      }),
    cancelScheduledPlanChange: (subscriptionId: string) =>
      request('DELETE', `/subscriptions/${id(subscriptionId, 'sub')}/change-plan/scheduled`),
    async updateCardUrl(subscriptionId: string, returnUrl: string): Promise<string> {
      const result = await request('POST', `/subscriptions/${id(subscriptionId, 'sub')}/update-payment-method`, { type: 'new', return_url: returnUrl });
      return dodoUrl(result?.payment_link);
    },
  };
}
export type DodoClient = ReturnType<typeof createDodoClient>;
