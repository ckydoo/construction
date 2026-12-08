import assert from 'node:assert/strict';
import { createDodoTestClient, validDodoMonthlyProduct } from '../src/lib/dodo-test-client';

async function main() {
  const product = { product_id: 'pdt_123', is_recurring: true, pricing_mode: null, price: { type: 'recurring_price', tax_inclusive: false, currency: 'USD', price: 600, payment_frequency_count: 1, payment_frequency_interval: 'Month', subscription_period_count: 20, subscription_period_interval: 'Year', trial_period_days: 0, discount: 0, discount_bps: 0, purchasing_power_parity: false } };
  assert.equal(validDodoMonthlyProduct(product, 'pdt_123', 600), true);
  for (const patch of [{ price: 601 }, { currency: 'ZWG' }, { payment_frequency_count: 2 }, { subscription_period_interval: 'Month', subscription_period_count: 1 }, { trial_period_days: 7 }, { discount_bps: 100 }, { purchasing_power_parity: true }]) assert.equal(validDodoMonthlyProduct({ ...product, price: { ...product.price, ...patch } }, 'pdt_123', 600), false);
  assert.equal(validDodoMonthlyProduct({ ...product, pricing_mode: 'by_country' }, 'pdt_123', 600), false);
  assert.throws(() => createDodoTestClient('dodo_live_secret'));
  let requests: { url: string; options: RequestInit }[] = [];
  const client = createDodoTestClient('dodo_test_example', async (url, options) => {
    requests.push({ url: String(url), options: options! });
    if (String(url).endsWith('/checkouts')) return Response.json({ session_id: 'cks_123', checkout_url: 'https://test.checkout.dodopayments.com/session/cks_123' });
    return Response.json({ cancel_at_next_billing_date: true });
  });
  const input = { productId: 'pdt_123', email: 'test@example.com', name: 'Test', returnUrl: 'https://myla.test/billing', attemptId: '00000000-0000-4000-8000-000000000001' };
  const checkout = await client.checkout(input);
  assert.equal(checkout.sessionId, 'cks_123');
  assert.equal(requests[0].url, 'https://test.dodopayments.com/checkouts');
  assert.equal(JSON.parse(String(requests[0].options.body)).metadata.myla_attempt_id, input.attemptId);
  await client.cancelAtPeriodEnd('sub_123');
  assert.equal(requests[1].url, 'https://test.dodopayments.com/subscriptions/sub_123');
  assert.equal(JSON.parse(String(requests[1].options.body)).cancel_at_next_billing_date, true);
  assert.throws(() => client.cancelAtPeriodEnd('../sub_123'));
  const evil = createDodoTestClient('dodo_test_example', async () => Response.json({ session_id: 'cks_123', checkout_url: 'https://evil.test/' }));
  await assert.rejects(() => evil.checkout(input));
  let count = 0;
  const fail = createDodoTestClient('dodo_test_example', async () => { count++; throw new Error('private'); });
  await assert.rejects(() => fail.checkout(input), { message: 'Dodo test request failed or its outcome is unknown' });
  assert.equal(count, 1, 'must not retry an ambiguous checkout');
  console.log('Dodo test checkout/cancellation client checks passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
