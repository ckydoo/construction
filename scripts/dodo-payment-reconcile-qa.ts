import assert from 'node:assert/strict';
import { reconcileDodoPayment, type VerifiedDodoPayment } from '../src/lib/dodo-payment-reconcile';

async function main() {
  const id = '00000000-0000-4000-8000-000000000001';
  const payment: any = { payment_id: 'pay_1', subscription_id: 'sub_1', subscription_ids: ['sub_1'], checkout_session_id: 'cks_1', status: 'succeeded', currency: 'USD', is_multi_subscription: false, is_update_payment_method: false, refund_status: null, total_amount: 690, tax: 90, service_periods: [{ subscription_id: 'sub_1', starts_at: '2026-01-01T00:00:00Z', ends_at: '2026-02-01T00:00:00Z' }] };
  const subscription: any = { subscription_id: 'sub_1', product_id: 'pdt_1', quantity: 1, on_demand: false, payment_frequency_count: 1, payment_frequency_interval: 'Month', metadata: { myla_attempt_id: id }, previous_billing_date: '2026-03-01T00:00:00Z', next_billing_date: '2026-04-01T00:00:00Z' };
  const attempt: any = { id, organizationId: 'org_1', environment: 'test', productId: 'pdt_1', planId: 'STARTER', state: 'session_open', subscriptionId: null, checkoutSessionId: 'cks_1' };
  let applied = 0; let result: VerifiedDodoPayment | null = null;
  const provider = { payment: async () => payment, subscription: async () => subscription };
  const store = { getAttempt: async () => attempt, applyVerifiedPayment: async (x: VerifiedDodoPayment) => { result = x; return ++applied === 1 ? 'applied' as const : 'duplicate' as const; } };
  const input = { environment: 'test' as const, paymentId: 'pay_1', provider, store };
  assert.equal(await reconcileDodoPayment(input), 'applied');
  assert.equal((result as VerifiedDodoPayment | null)?.periodStart, '2026-01-01T00:00:00.000Z');
  assert.equal((result as VerifiedDodoPayment | null)?.taxMinor, 90);
  assert.equal(await reconcileDodoPayment(input), 'duplicate');
  for (const patch of [{ status: 'processing' }, { refund_status: 'full' }, { tax: null }, { total_amount: 691 }, { subscription_ids: ['sub_1', 'sub_2'] }, { checkout_session_id: 'cks_other' }, { service_periods: [] }]) {
    await assert.rejects(() => reconcileDodoPayment({ ...input, provider: { ...provider, payment: async () => ({ ...payment, ...patch }) } }));
  }
  for (const patch of [{ productId: 'pdt_other' }, { environment: 'live' }, { subscriptionId: 'sub_other' }, { state: 'closed' }]) {
    await assert.rejects(() => reconcileDodoPayment({ ...input, store: { ...store, getAttempt: async () => ({ ...attempt, ...patch }) } }));
  }
  for (const patch of [{ metadata: { myla_attempt_id: 'other' } }, { quantity: 2 }, { on_demand: true }]) {
    await assert.rejects(() => reconcileDodoPayment({ ...input, provider: { ...provider, subscription: async () => ({ ...subscription, ...patch }) } }));
  }
  assert.equal(applied, 2, 'invalid events must never reach the settlement store');
  console.log('Dodo payment reconciliation checks passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
