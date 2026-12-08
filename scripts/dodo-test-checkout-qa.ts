import assert from 'node:assert/strict';
import { startDodoTestCheckout } from '../src/lib/dodo-test-checkout';

async function main() {
  const product = { product_id: 'pdt_1', is_recurring: true, pricing_mode: null, price: { type: 'recurring_price', tax_inclusive: false, currency: 'USD', price: 600, payment_frequency_count: 1, payment_frequency_interval: 'Month', subscription_period_count: 20, subscription_period_interval: 'Year', trial_period_days: 0 } };
  let state = 'none', checkoutCalls = 0;
  const store = {
    reserve: async (v: any) => { if (state !== 'none') throw Error('already reserved'); state = 'reserved'; return { ...v, id: '00000000-0000-4000-8000-000000000001' }; },
    openSession: async () => { assert.equal(state, 'reserved'); state = 'session_open'; },
    markUnknown: async () => { if (state === 'reserved') state = 'unknown'; },
  };
  const provider = { product: async () => product, checkout: async () => { checkoutCalls++; return { sessionId: 'cks_1', checkoutUrl: 'https://test.checkout.dodopayments.com/session/cks_1' }; } };
  const input = { organizationId: 'org', planId: 'STARTER' as const, productId: 'pdt_1', email: 'test@example.test', name: 'Test', returnUrl: 'https://myla.test/billing', store, provider };
  const [a, b] = await Promise.allSettled([startDodoTestCheckout(input), startDodoTestCheckout(input)]);
  assert.equal([a, b].filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(checkoutCalls, 1);
  assert.equal(state, 'session_open');
  state = 'none';
  await assert.rejects(() => startDodoTestCheckout({ ...input, provider: { ...provider, product: async () => ({ ...product, price: { ...product.price, price: 700 } }) } }));
  assert.equal(state, 'none');
  await assert.rejects(() => startDodoTestCheckout({ ...input, provider: { ...provider, checkout: async () => { checkoutCalls++; throw Error('timeout'); } } }), /outcome is unknown/);
  assert.equal(state, 'unknown');
  await assert.rejects(() => startDodoTestCheckout(input));
  assert.equal(checkoutCalls, 2);
  state = 'none';
  await assert.rejects(() => startDodoTestCheckout({ ...input, store: { ...store, openSession: async () => { throw Error('database unavailable'); } } }), /outcome is unknown/);
  assert.equal(state, 'unknown');
  console.log('Dodo checkout orchestration checks passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
