/* Dodo sandbox transport only. No automatic retries for mutations: a timeout
 * may mean the provider accepted a request even if no response arrived. This
 * client must not be wired to billing until checkout reservation, reconciliation
 * and the subscription lifecycle are implemented transactionally. */
type Fetcher = typeof fetch;
export type DodoTestCheckout = { sessionId: string; checkoutUrl: string };

export function createDodoTestClient(apiKey: string, fetcher: Fetcher = fetch) {
  if (!/^dodo_test_[^\s]+$/.test(apiKey)) throw new Error('A Dodo test-mode API key is required');
  async function request(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<any> {
    let response: Response;
    try {
      response = await fetcher(`https://test.dodopayments.com${path}`, {
        method, headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}), cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000),
      });
    } catch { throw new Error('Dodo test request failed or its outcome is unknown'); }
    if (!response.ok) throw new Error('Dodo test request failed or its outcome is unknown');
    try { return await response.json(); } catch { throw new Error('Dodo test response was invalid or its outcome is unknown'); }
  }
  function id(value: string, prefix: string) {
    if (!new RegExp(`^${prefix}_[A-Za-z0-9_-]{1,190}$`).test(value)) throw new Error('Invalid Dodo resource ID');
    return value;
  }
  return {
    product: (productId: string) => request('GET', `/products/${id(productId, 'pdt')}`),
    payment: (paymentId: string) => request('GET', `/payments/${id(paymentId, 'pay')}`),
    subscription: (subscriptionId: string) => request('GET', `/subscriptions/${id(subscriptionId, 'sub')}`),
    checkout: async (input: { productId: string; email: string; name: string; returnUrl: string; attemptId: string }): Promise<DodoTestCheckout> => {
      id(input.productId, 'pdt');
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.attemptId)) throw new Error('Invalid checkout attempt');
      let returnUrl: URL;
      try { returnUrl = new URL(input.returnUrl); } catch { throw new Error('Invalid return URL'); }
      if (returnUrl.protocol !== 'https:' || returnUrl.username || returnUrl.password || !input.email || !input.name) throw new Error('Invalid checkout details');
      const result = await request('POST', '/checkouts', { product_cart: [{ product_id: input.productId, quantity: 1 }],
        customer: { email: input.email, name: input.name }, return_url: returnUrl.toString(), billing_currency: 'USD',
        metadata: { myla_attempt_id: input.attemptId } });
      let checkoutUrl: URL;
      try { checkoutUrl = new URL(result.checkout_url); } catch { throw new Error('Dodo checkout response was invalid or its outcome is unknown'); }
      if (checkoutUrl.protocol !== 'https:' || checkoutUrl.hostname !== 'test.checkout.dodopayments.com' || checkoutUrl.port || checkoutUrl.username || checkoutUrl.password ||
          typeof result.session_id !== 'string' || !/^cks_[A-Za-z0-9_-]+$/.test(result.session_id)) throw new Error('Dodo checkout response was invalid or its outcome is unknown');
      return { sessionId: result.session_id, checkoutUrl: checkoutUrl.toString() };
    },
    cancelAtPeriodEnd: (subscriptionId: string) => request('PATCH', `/subscriptions/${id(subscriptionId, 'sub')}`, { cancel_at_next_billing_date: true }),
  };
}

/** Does a Dodo price or subscription repeat every `months` months? */
export function dodoRepeatsEvery(p: any, months: number): boolean {
  const count = p?.payment_frequency_count;
  return p?.payment_frequency_interval === 'Month' ? count === months : p?.payment_frequency_interval === 'Year' && count * 12 === months;
}
/** Fail closed if the configured product does not match MYLA's price and term. */
export function validDodoProduct(product: any, productId: string, amountMinor: number, months: number): boolean {
  const p = product?.price;
  const lasts = Number.isInteger(p?.subscription_period_count)
    ? p.subscription_period_count * (p.subscription_period_interval === 'Year' ? 12 : p.subscription_period_interval === 'Month' ? 1 : 0) : 0;
  return product?.product_id === productId && product?.is_recurring === true && product?.pricing_mode == null &&
    p?.type === 'recurring_price' && p?.currency === 'USD' && p?.price === amountMinor && dodoRepeatsEvery(p, months) &&
    // It must renew at least once, or the subscription would simply end.
    lasts > months &&
    (p?.discount ?? 0) === 0 && (p?.discount_bps ?? 0) === 0 && p?.purchasing_power_parity !== true && p?.pay_what_you_want !== true &&
    p?.tax_inclusive === false && (p?.trial_period_days ?? 0) === 0;
}
export const validDodoMonthlyProduct = (product: any, productId: string, amountMinor: number) => validDodoProduct(product, productId, amountMinor, 1);
