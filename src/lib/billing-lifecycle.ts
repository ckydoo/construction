/* Shared billing state transitions for Paynow primary and DPO Pay fallback.
 * No external payment call is made here; gateways call these helpers only after
 * amount/currency/reference verification. No business data is ever deleted. */
import {
  addDays, addMonths, billingConfig, billingError, dpoProvider, findOrCreateInvoice,
  gatewayPreference, getInvoices, getSubscription, invoiceGateway, iso, notifyBilling,
  primaryGateway, recordBillingEvent, updateInvoice, upsertSubscription,
  type BillingInvoice, type BillingProvider, type BillingSubscription,
} from './billing';
import { PLAN_MAP, PRICE_BOOK_VERSION, TERMS, TRIAL_DAYS, planLabel, termOf, type PlanId } from './billing-plans';
import { invoiceIsPayable } from './billing-checkout-safety';
import { recordMonitorEvent } from './monitor';
import { supabaseAdmin } from './supabase';

export type WalletTokens = { subscriptionToken: string; customerToken: string };

export async function startNoCardTrial(
  sub: BillingSubscription,
  planId: PlanId,
  email?: string | null,
): Promise<BillingSubscription> {
  if (sub.status !== 'trial_required') billingError('A trial has already been started for this organisation.', 409);
  const now = new Date();
  const preference = gatewayPreference(sub);
  const trialEnd = addDays(now, TRIAL_DAYS);
  const firstPeriodEnd = addMonths(trialEnd, 1);
  const next = await upsertSubscription(sub.organization_id, {
    plan_id: planId,
    status: 'trialing',
    gateway: preference === 'dpo' ? dpoProvider() : primaryGateway(),
    paynow_preferred: preference === 'paynow',
    trial_ends_at: iso(trialEnd),
    current_period_start: null,
    current_period_end: null,
    grace_until: null,
    switch_deadline: null,
    cancelled_at: null,
    dpo_customer_email: email || sub.dpo_customer_email,
    metadata: {
      ...(sub.metadata || {}),
      gatewayPreference: preference,
      trialType: 'no_card_7', trialDays: TRIAL_DAYS,
      cardRequired: false, trialRequiresCard: false,
      trialStartedAt: now.toISOString(), planAtTrialStart: planId,
      prepayAfterTrial: true, priceBookVersion: PRICE_BOOK_VERSION,
      priceUsd: PLAN_MAP[planId].priceUsd,
    },
  });
  // The invoice exists while the trial is active so the user may pay early.
  // Its paid month begins at trialEnd; paying it never shortens the 7-day trial.
  await findOrCreateInvoice({
    orgId: sub.organization_id, planId, gateway: invoiceGateway(next),
    periodStart: trialEnd, periodEnd: firstPeriodEnd, dueAt: trialEnd,
    metadata: {
      invoiceKind: 'subscription_prepay', prepayAfterTrial: true,
      trialEndsAt: iso(trialEnd), gatewayPreference: preference,
      taxIncluded: false,
    },
  });
  await notifyBilling(sub.organization_id, 'Your 7-day trial is active',
    `Your ${planLabel(planId)} workspace is fully usable until ${new Date(next.trial_ends_at || now).toLocaleDateString('en-GB')}. No card was collected. You can pay now or continue the trial; a paid month starts when the trial ends.`,
    'SUCCESS', '/billing');
  await recordBillingEvent(sub.organization_id, 'no_card_trial_started', next.trial_ends_at,
    `7-day no-card trial started on ${planLabel(planId)}; USD ${PLAN_MAP[planId].priceUsd.toFixed(2)}/month prepay invoice is available immediately.`);
  return next;
}

type InvoiceOptions = {
  renewal?: boolean;
  email?: string | null;
  metadata?: Record<string, any>;
  dpo?: Record<string, any>;
};

/** Create the first post-trial invoice or one renewal invoice, for the term the
 * customer last paid for. */
export async function createSubscriptionInvoice(
  sub: BillingSubscription,
  periodStart: Date | string,
  opts: InvoiceOptions = {},
): Promise<{ invoice: BillingInvoice; created: boolean }> {
  const cfg = billingConfig();
  const gateway = invoiceGateway(sub);
  const preference = gatewayPreference(sub);
  const dpoLike = gateway === 'dpo' || gateway === 'mock';
  const email = opts.email || sub.dpo_customer_email || null;
  if (email && !sub.dpo_customer_email) {
    await upsertSubscription(sub.organization_id, { dpo_customer_email: email });
  }
  const autodebit = Boolean(dpoLike && cfg.dpoRecurringEnabled && sub.dpo_subscription_token);
  const prepayAfterTrial = Boolean(sub.status === 'trialing' && opts.metadata?.prepayAfterTrial);
  const term = termOf(opts.metadata?.term ? opts.metadata : sub.metadata);
  const metadata: Record<string, any> = {
    term,
    renewal: Boolean(opts.renewal),
    prepayAfterTrial,
    invoiceKind: prepayAfterTrial ? 'subscription_prepay'
      : sub.status === 'trialing' ? 'subscription_initial' : 'subscription_renewal',
    gatewayPreference: dpoLike ? 'dpo' : 'paynow',
    invoiceRail: dpoLike ? 'dpo' : 'paynow',
    selectedRail: preference,
    autodebit,
    ...(opts.metadata || {}),
  };
  if (dpoLike) {
    metadata.dpo = {
      allowRecurrent: cfg.dpoRecurringEnabled,
      autodebit,
      email,
      mock: cfg.mode === 'qa',
      mockPaid: false,
      mockChargeResult: '000',
      ...(opts.dpo || {}),
    };
  }
  return findOrCreateInvoice({
    orgId: sub.organization_id,
    planId: sub.plan_id,
    gateway,
    periodStart,
    periodEnd: addMonths(periodStart, TERMS[term].months),
    dueAt: periodStart,
    metadata,
  });
}

/** Mark a verified invoice paid and restore full workspace access. */
export const PAID_TWICE = 'Paid twice, refund due';
export async function activatePaidInvoice(
  invoice: BillingInvoice,
  opts: {
    gateway: BillingProvider;
    gatewayReference?: string | null;
    transactionToken?: string | null;
    wallet?: WalletTokens | null;
    email?: string | null;
    rawStatus?: string | null;
    approval?: string | null;
  },
): Promise<BillingSubscription | null> {
  // A Paynow link opened before the customer moved to a card subscription can
  // still be paid. Record the money, but let Dodo keep deciding access.
  const carded = await getSubscription(invoice.organization_id);
  if (carded?.gateway === 'dodo' && carded.metadata?.dodoMandate === 'active') {
    if (invoice.status === 'paid') return carded;
    await updateInvoice(invoice.id, {
      status: 'paid', paid_at: iso(new Date()), raw_status: opts.rawStatus || 'Paid',
      gateway_reference: opts.gatewayReference || invoice.gateway_reference, cancelled_at: null, failure_reason: null,
    });
    await recordBillingEvent(invoice.organization_id, 'double_billing_alert', invoice.reference,
      `USD ${Number(invoice.amount_usd).toFixed(2)} was paid through ${opts.gateway} while a card subscription is active.`);
    await recordMonitorEvent({ kind: 'error', source: 'billing', message: 'An older payment link was paid while a card subscription is active; it may need a refund',
      detail: { organizationId: invoice.organization_id, reference: invoice.reference } });
    await notifyBilling(invoice.organization_id, 'We are checking a possible double payment',
      'You paid an older invoice while your card subscription is active. Contact support so any extra charge can be refunded. Your access is not affected.',
      'ALERT', '/billing');
    return carded;
  }
  // Opt-in only: migration and all gateway coordination must be verified before
  // enabling this branch. Never fall back to non-atomic writes if RPC fails.
  if (process.env.BILLING_ATOMIC_SETTLEMENT_ENABLED === 'true') {
    const { data, error } = await supabaseAdmin().rpc('settle_verified_billing_invoice', {
      p_org: invoice.organization_id, p_invoice: invoice.id, p_provider: opts.gateway,
      p_expected_reference: invoice.reference, p_expected_amount: invoice.amount_usd,
      p_expected_period_start: invoice.period_start, p_expected_period_end: invoice.period_end,
      p_gateway_reference: opts.gatewayReference || null, p_transaction_token: opts.transactionToken || null,
      p_wallet_subscription: opts.wallet?.subscriptionToken || null, p_wallet_customer: opts.wallet?.customerToken || null,
      p_email: opts.email || null, p_raw_status: opts.rawStatus || null, p_approval: opts.approval || null,
    });
    if (error || (data !== 'applied' && data !== 'duplicate')) billingError('Payment settlement requires reconciliation.', 503);
    const settled = await getSubscription(invoice.organization_id);
    if (!settled) billingError('Subscription record not found after settlement.', 503);
    if (data === 'applied') {
      await notifyBilling(invoice.organization_id, 'Payment received',
        invoice.metadata?.invoiceKind === 'plan_adjustment'
          ? 'Your prorated plan adjustment is paid. No data was changed.'
          : 'Your subscription payment has been recorded. Your business data was not changed.',
        'SUCCESS', '/billing');
      await recordBillingEvent(invoice.organization_id, 'payment_received', invoice.reference,
        `Paid USD ${Number(invoice.amount_usd).toFixed(2)} through ${opts.gateway}.`);
    }
    return settled;
  }
  const sub = await getSubscription(invoice.organization_id);
  if (!sub) billingError('Subscription record not found.', 404);
  if (invoice.status === 'paid') return sub;

  const all = await getInvoices(invoice.organization_id, 100);
  const duplicate = all.find(i => i.id !== invoice.id && i.status === 'paid'
    && i.period_start.slice(0, 10) === invoice.period_start.slice(0, 10)
    && i.metadata?.invoiceKind !== 'plan_adjustment'
    && invoice.metadata?.invoiceKind !== 'plan_adjustment');
  if (duplicate) {
    await notifyBilling(invoice.organization_id, 'Duplicate-payment review required',
      'Two gateways recorded a payment for one period. Contact support so one charge can be refunded; access remains active.',
      'ALERT', '/billing');
    await recordBillingEvent(invoice.organization_id, 'double_billing_alert', invoice.reference,
      'Two paid invoices overlap for one subscription period.');
  }

  // This invoice was replaced, and its month is already paid. Only one paid
  // invoice can hold a month, so note the money here and have it refunded.
  if (invoice.status === 'cancelled' && (duplicate || invoice.metadata?.invoiceKind === 'plan_adjustment')) {
    await updateInvoice(invoice.id, {
      raw_status: PAID_TWICE, gateway_reference: opts.gatewayReference || invoice.gateway_reference,
      failure_reason: duplicate ? 'Paid after another invoice for the same month; refund due' : 'Paid after the plan change was cancelled; refund due',
    });
    await recordMonitorEvent({ kind: 'error', source: 'billing', message: duplicate ? 'Two payments were made for the same month; one needs a refund' : 'A cancelled plan change was paid; it needs a refund',
      detail: { organizationId: invoice.organization_id, reference: invoice.reference, amountUsd: Number(invoice.amount_usd) } });
    return sub;
  }

  if (invoice.metadata?.invoiceKind !== 'plan_adjustment') {
    // Picking another package reissues the invoice. If the older payment page was
    // the one paid, the other invoice for the same month is no longer owed.
    for (const other of all) {
      if (other.id === invoice.id || other.status !== 'pending' || other.metadata?.invoiceKind === 'plan_adjustment') continue;
      const shared = Math.min(Date.parse(other.period_end), Date.parse(invoice.period_end))
        - Math.max(Date.parse(other.period_start), Date.parse(invoice.period_start));
      if (shared > 86_400_000) await updateInvoice(other.id, { status: 'cancelled', cancelled_at: iso(new Date()), failure_reason: 'This month was paid with another invoice' });
    }
  }

  const dpoMeta = { ...(invoice.metadata?.dpo || {}) };
  if (opts.transactionToken) dpoMeta.transactionToken = opts.transactionToken;
  if (opts.approval) dpoMeta.lastApproval = opts.approval;
  const dpoLike = Boolean(invoice.metadata?.dpo) || Boolean(opts.wallet) || opts.gateway === 'dpo';
  const metadata: Record<string, any> = {
    ...(invoice.metadata || {}),
    ...(Object.keys(dpoMeta).length ? { dpo: dpoMeta } : {}),
    lastPaidGateway: opts.gateway,
    lastPaidInvoiceId: invoice.id,
    lastPaidReference: invoice.reference,
  };
  if (opts.wallet) metadata.dpoTokenised = true;

  await updateInvoice(invoice.id, {
    status: 'paid', paid_at: iso(new Date()),
    raw_status: opts.rawStatus || 'Paid',
    gateway_reference: opts.gatewayReference || invoice.gateway_reference,
    metadata,
  });

  // A prorated adjustment is not a subscription period. Keep the existing
  // period and access, settle the audited change, and avoid double billing.
  if (invoice.metadata?.invoiceKind === 'plan_adjustment') {
    const changeId = invoice.metadata?.planChange?.id || null;
    if (changeId) {
      const { data: change } = await supabaseAdmin().from('billing_plan_changes')
        .update({ status: 'applied', applied_at: iso(new Date()) })
        .eq('id', changeId).select('*').maybeSingle();
      if (change) {
        await recordBillingEvent(invoice.organization_id, 'plan_change_applied', changeId,
          `Paid USD ${Number(invoice.amount_usd).toFixed(2)} prorated adjustment for ${PLAN_MAP[change.to_plan as PlanId].name}.`);
      }
    }
    const settled = await upsertSubscription(invoice.organization_id, {
      last_payment_at: iso(new Date()),
      metadata: { ...(sub.metadata || {}), outstandingPlanAdjustmentId: null, lastPaidInvoiceId: invoice.id },
    });
    await notifyBilling(invoice.organization_id, 'Payment received',
      'Your prorated plan adjustment is paid and the upgrade is confirmed. No data was changed.',
      'SUCCESS', '/billing');
    await recordBillingEvent(invoice.organization_id, 'payment_received', invoice.reference,
      `Paid USD ${Number(invoice.amount_usd).toFixed(2)} plan adjustment through ${opts.gateway}.`);
    return settled;
  }

  // Early trial payment: keep the full 7-day trial and schedule the paid month
  // to begin at trialEnd, instead of activating the subscription immediately.
  const prepayAfterTrial = Boolean(invoice.metadata?.prepayAfterTrial && sub.status === 'trialing');
  const patch: Partial<BillingSubscription> = {
    status: prepayAfterTrial ? 'trialing' : 'active',
    // The subscription plan is authoritative after an immediate upgrade; the
    // invoice may retain its historical plan for accounting. Never revert it,
    // unless the customer picked the package while paying this invoice.
    gateway: invoice.gateway, plan_id: invoice.metadata?.planChosen ? invoice.plan_id : sub.plan_id,
    current_period_start: invoice.period_start, current_period_end: invoice.period_end,
    grace_until: null, switch_deadline: null, cancelled_at: null,
    last_payment_at: iso(new Date()),
    metadata: {
      ...(sub.metadata || {}), term: termOf(invoice.metadata),
      lastPaidGateway: opts.gateway, lastPaidInvoiceId: invoice.id,
      lastPaidReference: invoice.reference,
      ...(prepayAfterTrial ? { prepaidThrough: invoice.period_end, prepayPaidAt: iso(new Date()) } : {}),
      ...(opts.wallet ? { dpoTokenised: true } : {}),
    },
  };
  if (dpoLike) {
    patch.dpo_last_reference = invoice.reference;
    patch.dpo_last_transaction_token = opts.transactionToken || null;
    patch.dpo_customer_email = opts.email || invoice.metadata?.dpo?.email || sub.dpo_customer_email;
    if (opts.wallet) {
      patch.dpo_subscription_token = opts.wallet.subscriptionToken;
      patch.dpo_customer_token = opts.wallet.customerToken;
      patch.dpo_tokenised_at = iso(new Date());
    }
  } else {
    patch.paynow_last_reference = invoice.reference;
  }
  const next = await upsertSubscription(invoice.organization_id, patch);
  await notifyBilling(invoice.organization_id, 'Payment received',
    prepayAfterTrial
      ? `Your full ${TRIAL_DAYS}-day trial remains active. Your paid ${PLAN_MAP[invoice.plan_id].name} period starts ${new Date(invoice.period_start).toLocaleDateString('en-GB')}. No data was changed.`
      : `Your MYLA ${PLAN_MAP[invoice.plan_id].name} subscription is active until ${new Date(invoice.period_end).toLocaleDateString('en-GB')}. No data was changed.`,
    'SUCCESS', '/billing');
  await recordBillingEvent(invoice.organization_id, 'payment_received', invoice.reference,
    `Paid USD ${Number(invoice.amount_usd).toFixed(2)} through ${opts.gateway}${prepayAfterTrial ? `; prepaid period starts ${invoice.period_start}.` : '.'}`);
  return next;
}

/** Reopen an unpaid invoice before sending the customer to a gateway.
 *
 * A locked or ended workspace had no access, so its month restarts at the time of
 * payment instead of charging for days it could not use. Reminder timestamps
 * are filled in so the daily sweep does not run a second grace cycle. */
export async function reopenInvoiceForCheckout(
  invoice: BillingInvoice, sub: BillingSubscription, all: BillingInvoice[],
): Promise<BillingInvoice> {
  if (sub.status === 'comped') billingError('This workspace is complimentary, so no payment is due.', 409);
  if (sub.gateway === 'dodo' && sub.metadata?.dodoMandate === 'active')
    billingError('Your card subscription pays this automatically. Update your card in Billing if a payment failed.', 409);
  if (!invoiceIsPayable(invoice, all)) billingError('This invoice is no longer awaiting payment.', 409);
  const restart = ['locked', 'cancelled'].includes(sub.status) && invoice.metadata?.invoiceKind !== 'plan_adjustment';
  if (invoice.status === 'pending' && !restart) return invoice;
  const now = new Date();
  const at = now.toISOString();
  const { data, error } = await supabaseAdmin().from('billing_invoices').update({
    status: 'pending', failed_at: null, failure_reason: null, raw_status: 'Payable now',
    reminder_upcoming_at: invoice.reminder_upcoming_at || at,
    reminder_due_at: invoice.reminder_due_at || at,
    reminder_grace_at: invoice.reminder_grace_at || at,
    ...(restart ? { period_start: at, period_end: addMonths(now, TERMS[termOf(invoice.metadata)].months).toISOString(), due_at: at } : {}),
    metadata: {
      ...(invoice.metadata || {}), reopenedAt: at,
      ...(restart ? { originalPeriodStart: invoice.metadata?.originalPeriodStart || invoice.period_start } : {}),
    },
  }).eq('id', invoice.id).eq('status', invoice.status).select('*').maybeSingle();
  if (error) throw new Error(error.message);
  // A payment notification may have settled the invoice since it was read.
  if (!data) billingError('This invoice has just been updated. Refresh Billing and try again.', 409);
  return data as BillingInvoice;
}

/** Open a Paynow invoice for a workspace whose subscription has ended, so the
 * customer can come back or move from a card to Paynow. */
export async function startPaynowPeriod(sub: BillingSubscription, email?: string | null): Promise<BillingInvoice> {
  if (sub.status === 'comped') billingError('This workspace is complimentary, so no payment is due.', 409);
  if (sub.gateway === 'dodo' && sub.metadata?.dodoMandate === 'active')
    billingError('Cancel your card subscription first. You can pay with Paynow when the time already covered ends.', 409);
  const now = new Date();
  const endedCard = sub.gateway === 'dodo' && sub.metadata?.dodoMandate === 'ended';
  if (sub.status !== 'cancelled' && !(endedCard && ['active', 'trialing'].includes(sub.status)))
    billingError('Pay the open invoice in Billing.', 409);
  const until = sub.status === 'cancelled' ? null
    : [sub.current_period_end, sub.status === 'trialing' ? sub.trial_ends_at : null]
      .filter((d): d is string => Boolean(d && new Date(d) > now)).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  const { invoice } = await createSubscriptionInvoice(sub, until || now, {
    email, ...(sub.status === 'trialing' ? { metadata: { prepayAfterTrial: true, trialEndsAt: sub.trial_ends_at } } : {}),
  });
  // Nothing is owed until the customer pays, so the sweep sends no reminders.
  const at = now.toISOString();
  return updateInvoice(invoice.id, { reminder_upcoming_at: at, reminder_due_at: at, reminder_grace_at: at });
}

/** A decline/expiry starts the 3-day read-only grace, never a deletion. */
export async function markInvoiceFailed(invoice: BillingInvoice, reason: string, rawStatus?: string | null): Promise<void> {
  if (invoice.status === 'paid') return;
  // Already replaced or withdrawn, so its outcome no longer affects access.
  if (invoice.status === 'cancelled') { await updateInvoice(invoice.id, { raw_status: rawStatus || 'Failed' }); return; }
  const now = new Date();
  const sub = await getSubscription(invoice.organization_id);
  const coveredUntil = sub?.status === 'trialing' ? sub.trial_ends_at
    : sub?.status === 'active' ? sub.current_period_end : null;
  const covered = sub?.status === 'comped' || (sub?.gateway === 'dodo' && sub.metadata?.dodoMandate === 'active') || (Boolean(coveredUntil && new Date(coveredUntil) > now)
    && invoice.metadata?.invoiceKind !== 'plan_adjustment');
  // An abandoned checkout must not end free access, a trial or a paid month early, nor start a
  // new grace period for a locked workspace. The invoice stays open to retry.
  if (sub && (covered || sub.status === 'locked' || sub.status === 'cancelled')) {
    await updateInvoice(invoice.id, { raw_status: rawStatus || 'Failed', failure_reason: reason });
    await notifyBilling(invoice.organization_id, 'Payment not completed',
      covered ? 'No payment was taken and your access has not changed. You can try again from Billing.'
        : 'No payment was taken. Pay the open invoice in Billing to unlock your workspace.',
      'WARNING', '/billing');
    await recordBillingEvent(invoice.organization_id, 'payment_failed', invoice.reference, reason);
    return;
  }
  await updateInvoice(invoice.id, {
    status: 'failed', failed_at: iso(now), raw_status: rawStatus || 'Failed',
    failure_reason: reason,
  });
  if (!sub) return;
  await upsertSubscription(invoice.organization_id, {
    status: 'past_due', grace_until: iso(addDays(now, 3)),
    metadata: { ...(sub.metadata || {}), lastPaymentFailure: reason, lastFailedInvoiceId: invoice.id },
  });
  await notifyBilling(invoice.organization_id, 'Payment not completed',
    'Your workspace is read-only for three days while you retry the invoice. No data is deleted.',
    'WARNING', '/billing');
  await recordBillingEvent(invoice.organization_id, 'payment_failed', invoice.reference, reason);
}

export async function cancelSubscription(sub: BillingSubscription): Promise<BillingSubscription> {
  const now = new Date();
  const next = await upsertSubscription(sub.organization_id, {
    cancelled_at: iso(now),
    ...(sub.status === 'trial_required' ? { status: 'cancelled' as const } : {}),
    metadata: { ...(sub.metadata || {}), cancelAtPeriodEnd: true, cancellationRequestedAt: now.toISOString() },
  });
  await notifyBilling(sub.organization_id, 'Cancellation scheduled',
    'Your subscription will end at the close of the current paid period. All workspace data stays intact.', 'INFO', '/billing');
  await recordBillingEvent(sub.organization_id, 'cancellation_requested', iso(now),
    'Owner/Admin requested cancellation at period end.');
  return next;
}

/** Locally forget DPO tokens after cancellation or card revocation. */
export async function clearDpoTokens(orgId: string): Promise<void> {
  const sub = await getSubscription(orgId);
  if (!sub) return;
  await upsertSubscription(orgId, {
    dpo_subscription_token: null,
    dpo_customer_token: null,
    dpo_last_transaction_token: null,
    dpo_tokenised_at: null,
    metadata: { ...(sub.metadata || {}), dpoCardRevokedAt: new Date().toISOString(), dpoTokenised: false },
  });
}
