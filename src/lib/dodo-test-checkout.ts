import { validDodoMonthlyProduct, type DodoTestCheckout } from './dodo-test-client';
import { planAmountMinor, type PlanId } from './billing-plans';

/* Test-mode orchestration. This deliberately does not update MYLA subscriptions
 * or invoices. Callers must authorize the organization before invoking it. */
type TestPlan = PlanId;
type Attempt = { id: string; organizationId: string; productId: string; planId: TestPlan };
type Provider = {
  product: (id: string) => Promise<unknown>;
  checkout: (input: { productId: string; email: string; name: string; returnUrl: string; attemptId: string }) => Promise<DodoTestCheckout>;
};
type Store = {
  /** Must be an atomic insert with one non-closed attempt per organization. */
  reserve: (input: Omit<Attempt, 'id'>) => Promise<Attempt>;
  /** Must compare-and-set state = reserved. */
  openSession: (id: string, sessionId: string) => Promise<void>;
  /** Must not reopen a closed attempt or erase a recorded session. */
  markUnknown: (id: string) => Promise<void>;
};

export async function startDodoTestCheckout(input: {
  organizationId: string; planId: TestPlan; productId: string; email: string; name: string; returnUrl: string;
  provider: Provider; store: Store;
}): Promise<DodoTestCheckout> {
  if (!['STARTER', 'PRO', 'ENTERPRISE'].includes(input.planId) || !input.organizationId || !/^pdt_[A-Za-z0-9_-]+$/.test(input.productId) || !input.email || !input.name) throw new Error('Invalid test checkout details');
  const amount = planAmountMinor(input.planId);
  // Read-only validation happens before reservation. Never trust a configured
  // product ID without verifying its actual price and recurrence with Dodo.
  const product = await input.provider.product(input.productId);
  if (!validDodoMonthlyProduct(product, input.productId, amount)) throw new Error('Dodo test product does not match the MYLA monthly plan');
  const attempt = await input.store.reserve({ organizationId: input.organizationId, planId: input.planId, productId: input.productId });
  if (attempt.organizationId !== input.organizationId || attempt.productId !== input.productId || attempt.planId !== input.planId) {
    throw new Error('Checkout reservation does not match the request');
  }
  // Once the external call starts, any failure is ambiguous. Keep the attempt
  // blocked for reconciliation; never blindly create another checkout.
  try {
    const session = await input.provider.checkout({ productId: input.productId, email: input.email, name: input.name, returnUrl: input.returnUrl, attemptId: attempt.id });
    await input.store.openSession(attempt.id, session.sessionId);
    return session;
  } catch {
    try { await input.store.markUnknown(attempt.id); } catch { /* reserved remains blocking */ }
    throw new Error('Dodo test checkout outcome is unknown; reconcile this attempt before retrying');
  }
}
