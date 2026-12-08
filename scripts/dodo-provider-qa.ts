import assert from 'node:assert/strict';
import { matchesDodoRecurringPayment } from '../src/lib/dodo-payment-verification';
import { createDodoReader } from '../src/lib/dodo-provider';

async function main() {
  const expected = { paymentId: 'pay_1', subscriptionId: 'sub_1', productId: 'pdt_1', amountMinor: 600, periodStart: '2026-01-01T00:00:00Z', periodEnd: '2026-02-01T00:00:00Z' };
  const payment = { payment_id: 'pay_1', subscription_id: 'sub_1', subscription_ids: ['sub_1'], status: 'succeeded', currency: 'USD', total_amount: 600, refund_status: null, is_update_payment_method: false, is_multi_subscription: false };
  const subscription = { subscription_id: 'sub_1', product_id: 'pdt_1', quantity: 1, payment_frequency_count: 1, payment_frequency_interval: 'Month', on_demand: false, previous_billing_date: expected.periodStart, next_billing_date: expected.periodEnd };
  const check = (p: unknown = payment, s: unknown = subscription) => matchesDodoRecurringPayment({ payment: p, subscription: s, expected });
  assert.equal(check(), true);
  for (const patch of [{ status: 'processing' }, { currency: 'ZWG' }, { total_amount: 601 }, { refund_status: 'partial' }, { is_update_payment_method: true }, { is_multi_subscription: true }, { subscription_id: 'sub_other' }, { subscription_ids: ['sub_1', 'sub_other'] }]) assert.equal(check({ ...payment, ...patch }), false);
  for (const patch of [{ product_id: 'pdt_other' }, { quantity: 2 }, { on_demand: true }, { next_billing_date: '2026-03-01T00:00:00Z' }]) assert.equal(check(payment, { ...subscription, ...patch }), false);
  let called = 0;
  const reader = createDodoReader({ environment: 'test', apiKey: 'dodo_test_example', fetcher: async (url, options) => {
    called++;
    assert.equal(url, 'https://test.dodopayments.com/payments/pay_1');
    assert.equal((options?.headers as Record<string, string>).Authorization, 'Bearer dodo_test_example');
    assert.equal(options?.redirect, 'error');
    return new Response(JSON.stringify(payment), { status: 200 });
  } });
  assert.deepEqual(await reader.payment('pay_1'), payment);
  await assert.rejects(() => reader.payment('../other'));
  assert.equal(called, 1);
  assert.throws(() => createDodoReader({ environment: 'live', apiKey: 'dodo_test_example' }));
  const failed = createDodoReader({ environment: 'test', apiKey: 'dodo_test_example', fetcher: async () => { throw new Error('secret details'); } });
  await assert.rejects(() => failed.payment('pay_1'), { message: 'Dodo verification request failed' });
  console.log('Dodo provider verification checks passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
