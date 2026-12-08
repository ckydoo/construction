/* Preconditions for a future atomic Dodo settlement. This function performs no
 * database writes and does not authorize a charge. The caller must independently
 * authenticate the provider response and recheck these facts under database locks.
 * Do not wire to live billing without shared rail coordination and reconciliation. */
import { isPlanId, planAmountMinor } from './billing-plans';
import type { VerifiedDodoPayment } from './dodo-payment-reconcile';

type Subscription = {
  organizationId: string;
  planId: string;
  status: string;
  cancelledAt: string | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
};
type Invoice = {
  id: string;
  organizationId: string;
  planId: string;
  gateway: string;
  status: string;
  currency: string;
  amountMinor: number;
  periodStart: string;
  periodEnd: string;
  paymentId: string | null;
  invoiceKind: string | null;
};
export type DodoSettlementDecision =
  | { kind: 'settle'; preserveTrial: boolean }
  | { kind: 'review'; reason: string };

const timestamp = (s: string | null): number => s === null ? NaN : Date.parse(s);

export function evaluateDodoSettlement(input: {
  payment: VerifiedDodoPayment;
  subscription: Subscription;
  invoice: Invoice;
  /** All other pending or paid subscription invoices that overlap the period.
   * The caller must query this without a pagination limit and lock appropriately. */
  overlappingInvoiceExists: boolean;
  now: Date;
}): DodoSettlementDecision {
  const { payment: p, subscription: s, invoice: i } = input;
  const review = (reason: string): DodoSettlementDecision => ({ kind: 'review', reason });
  const start = timestamp(p.periodStart), end = timestamp(p.periodEnd);
  const trialEnd = timestamp(s.trialEndsAt), now = input.now.getTime();
  if (!Number.isFinite(now) || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return review('invalid_period');
  if (!isPlanId(p.planId) || !i.id || !p.organizationId || p.organizationId !== s.organizationId ||
      p.organizationId !== i.organizationId || p.planId !== s.planId || p.planId !== i.planId) return review('binding_mismatch');
  if (i.gateway !== 'dodo' || i.status !== 'pending' || i.currency !== 'USD' || i.invoiceKind === 'plan_adjustment' || i.paymentId !== null)
    return review('invoice_not_settleable');
  if (!Number.isSafeInteger(p.amountMinor) || !Number.isSafeInteger(p.taxMinor) || p.taxMinor < 0 ||
      !Number.isSafeInteger(i.amountMinor) || p.amountMinor - p.taxMinor !== i.amountMinor ||
      i.amountMinor !== planAmountMinor(p.planId)) return review('amount_mismatch');
  if (timestamp(i.periodStart) !== start || timestamp(i.periodEnd) !== end) return review('period_mismatch');
  if (input.overlappingInvoiceExists) return review('overlapping_invoice');
  if (s.cancelledAt !== null || !['trialing','active','past_due','grace','locked'].includes(s.status)) return review('subscription_not_settleable');
  if (s.status === 'trialing') {
    if (!Number.isFinite(trialEnd) || start !== trialEnd) return review('trial_period_mismatch');
    return { kind: 'settle', preserveTrial: now < trialEnd };
  }
  // A paid renewal must continue the known billing period. If the existing
  // subscription state does not prove that continuity, reconcile manually.
  const currentEnd = timestamp(s.currentPeriodEnd);
  if (!Number.isFinite(currentEnd) || start !== currentEnd) return review('renewal_period_mismatch');
  return { kind: 'settle', preserveTrial: false };
}
