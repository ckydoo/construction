/* Card subscriptions through Dodo, for workspaces in any country.
 *
 * Every trigger (webhook, return from checkout, daily sweep) runs the same
 * syncDodoSubscription: read the truth from Dodo's API, record any successful
 * payment once, then apply the access rules. A lost, repeated or out-of-order
 * webhook therefore cannot change the result. */
import {
  billingError, getSubscription, notifyBilling, recordBillingEvent, type BillingSubscription,
} from './billing';
import { canChoosePlan, PLAN_CHOICE_CLOSED } from './billing-checkout-safety';
import { PLAN_IDS, PLAN_MAP, TERMS, TERM_IDS, longTermsEnabled, planAmountMinor, planChangeDirection, planLabel, type BillingTerm, type PlanId } from './billing-plans';
import { createDodoClient, dodoId, DodoRequestError, type DodoClient } from './dodo-client';
import { dodoLiveConfig, dodoPlanForProduct, isZimbabwe } from './dodo-live-config';
import { dodoRepeatsEvery, validDodoProduct } from './dodo-test-client';
import { recordMonitorEvent } from './monitor';
import { supabaseAdmin } from './supabase';

const DAY = 86_400_000;
const SESSION_MS = DAY; // Dodo checkout links last 24 hours.
const ATTEMPT_COLUMNS = 'id,organization_id,environment,plan_id,product_id,state,checkout_session_id,checkout_url,subscription_id,provider_status,cancel_at_period_end,next_billing_at,covered_until,created_at';

type Attempt = {
  id: string; organization_id: string; environment: string; plan_id: PlanId; product_id: string; state: string;
  checkout_session_id: string | null; checkout_url: string | null; subscription_id: string | null;
  provider_status: string | null; cancel_at_period_end: boolean; next_billing_at: string | null; covered_until: string | null; created_at: string;
};
type Observation = { result: string; before: string; after: string };

const attempts = () => supabaseAdmin().from('dodo_checkout_attempts');
const shortDate = (value: string) => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function connection() {
  const cfg = dodoLiveConfig();
  if (!cfg.connected) billingError('Card payments are not available right now.', 503);
  return { cfg, client: createDodoClient(cfg) };
}
function dodoFailure(e: unknown): never {
  if (e instanceof DodoRequestError) {
    console.error('[dodo]', e.message);
    billingError('The card payment service could not complete this. Refresh Billing before you try again.', 502);
  }
  throw e;
}

export function hasDodoMandate(sub: Pick<BillingSubscription, 'gateway' | 'metadata'> | null | undefined): boolean {
  return sub?.gateway === 'dodo' && sub.metadata?.dodoMandate === 'active';
}

function termProduct(cfg: ReturnType<typeof dodoLiveConfig>, plan: PlanId, term: BillingTerm): string {
  const id = cfg.byTerm[term][plan];
  if (term !== 'MONTHLY' && (!longTermsEnabled() || dodoPlanForProduct(cfg.byTerm, id)?.term !== term || !dodoId(id, 'pdt')))
    billingError(`${TERMS[term].label} card payments are not available right now.`, 409);
  return id;
}

async function openAttempts(orgId: string, environment: string): Promise<Attempt[]> {
  const { data, error } = await attempts().select(ATTEMPT_COLUMNS)
    .eq('organization_id', orgId).eq('environment', environment).neq('state', 'closed');
  if (error) throw new Error('Dodo checkout lookup failed');
  return (data || []) as Attempt[];
}
async function boundAttempt(sub: BillingSubscription, environment: string): Promise<Attempt> {
  const { data, error } = await attempts().select(ATTEMPT_COLUMNS).eq('id', String(sub.metadata?.dodoAttemptId || ''))
    .eq('organization_id', sub.organization_id).eq('environment', environment).maybeSingle();
  if (error) throw new Error('Dodo subscription lookup failed');
  if (!data?.subscription_id) billingError('No card subscription was found for this workspace.', 409);
  return data as Attempt;
}
async function closeUnusedAttempt(id: string): Promise<void> {
  const { error } = await attempts().update({ state: 'closed', updated_at: new Date().toISOString() })
    .eq('id', id).is('subscription_id', null);
  if (error) throw new Error('Could not close the previous checkout');
}

/** Time the workspace may already use, which the card must not be charged for. */
export function dodoCoveredTime(sub: BillingSubscription, now = new Date()): { until: string | null; kind: 'trial' | 'paid' | null; days: number } {
  const later = (value: string | null) => Boolean(value && new Date(value) > now);
  const paid = (sub.status === 'active' || (sub.status === 'trialing' && sub.metadata?.prepaidThrough)) && later(sub.current_period_end);
  const until = paid ? sub.current_period_end : sub.status === 'trialing' && later(sub.trial_ends_at) ? sub.trial_ends_at : null;
  return {
    until, kind: until ? (paid ? 'paid' : 'trial') : null,
    days: until ? Math.ceil((new Date(until).getTime() - now.getTime()) / DAY) : 0,
  };
}

export async function startDodoSubscription(input: {
  sub: BillingSubscription; email: string; name: string; billingUrl: string; planId?: PlanId; term?: BillingTerm;
}): Promise<{ url: string }> {
  const { sub } = input;
  const orgId = sub.organization_id;
  const planId = input.planId || sub.plan_id;
  const term = input.term || 'MONTHLY';
  const { cfg, client } = connection();
  const productId = termProduct(cfg, planId, term);
  if (!cfg.ready) billingError('Card payments are not available right now.', 503);
  if (sub.status === 'comped') billingError('This workspace is complimentary, so no payment is due.', 409);
  if (sub.status === 'trial_required') billingError('Start your free trial first. You can add a card at any time during it.', 409);
  if (hasDodoMandate(sub)) billingError('This workspace already has a card subscription.', 409);
  if (sub.dpo_subscription_token) billingError('Contact support to move your existing card subscription.', 409);
  if (sub.pending_plan_id || sub.metadata?.outstandingPlanAdjustmentId)
    billingError('Finish or cancel your pending plan change before switching to card payments.', 409);

  if (planId !== sub.plan_id && !canChoosePlan(sub)) billingError(PLAN_CHOICE_CLOSED, 409);

  const covered = dodoCoveredTime(sub);
  const sameTime = (a: string | null, b: string | null) => (a ? Date.parse(a) : 0) === (b ? Date.parse(b) : 0);
  for (const open of await openAttempts(orgId, cfg.environment)) {
    if (open.subscription_id) billingError('This workspace already has a card subscription.', 409);
    const age = Date.now() - new Date(open.created_at).getTime();
    // Reuse a link that still works, leaving an hour to complete it. A Paynow
    // payment since then changes when the card should first be charged.
    if (open.state === 'session_open' && open.checkout_url && open.product_id === productId && sameTime(open.covered_until, covered.until) && age < SESSION_MS - DAY / 24)
      return { url: open.checkout_url };
    if (open.state === 'reserved' && age < 60_000) billingError('Your checkout is being prepared. Try again in a minute.', 409);
    // Expired, for another plan, or its link was never shown to anyone.
    await closeUnusedAttempt(open.id);
  }

  try {
    if (!validDodoProduct(await client.product(productId), productId, planAmountMinor(planId, term), TERMS[term].months)) {
      await alertOperator('Dodo product does not match the MYLA price', { plan: planId, term });
      billingError('Card payments for this plan are not available right now.', 503);
    }
  } catch (e) { dodoFailure(e); }

  const { data, error } = await attempts().insert({
    organization_id: orgId, environment: cfg.environment, plan_id: planId, product_id: productId, state: 'reserved',
    covered_until: covered.until, covered_kind: covered.kind,
  }).select('id').single();
  if (error?.code === '23505') billingError('Your checkout is being prepared. Try again in a minute.', 409);
  if (error || !data) throw new Error('Could not start the card checkout');
  try {
    const session = await client.checkout({
      productId, attemptId: String(data.id), email: input.email, name: input.name, trialDays: covered.days,
      returnUrl: `${input.billingUrl}?card=return`, cancelUrl: `${input.billingUrl}?card=cancelled`,
    });
    const saved = await attempts().update({
      state: 'session_open', checkout_session_id: session.sessionId, checkout_url: session.url, updated_at: new Date().toISOString(),
    }).eq('id', data.id).eq('state', 'reserved').select('id').maybeSingle();
    if (saved.error || !saved.data) throw new Error('Could not save the card checkout');
    return { url: session.url };
  } catch (e) {
    // Nobody has seen the link, so nothing can be charged through it.
    await closeUnusedAttempt(String(data.id)).catch(() => {});
    dodoFailure(e);
  }
}

async function alertOperator(message: string, detail: Record<string, unknown>): Promise<void> {
  console.error('[dodo]', message, detail);
  await recordMonitorEvent({ kind: 'error', source: 'dodo-billing', message, detail });
}

export type DodoPaymentRecord = {
  plan: PlanId; kind: 'period' | 'adjustment'; start: string; end: string; total: number; tax: number; paidAt: string;
};
/** Calendar lengths, in days, with a day of slack. Also in settle_dodo_payment. */
const TERM_DAYS: Record<BillingTerm, [number, number]> = { MONTHLY: [27, 32], QUARTERLY: [88, 94], ANNUAL: [364, 367] };
/** Turn one successful Dodo payment into a billing record, or explain why not. */
export function readDodoPayment(payment: any, subscriptionId: string, currentPlan: PlanId, paidThrough: string | null): DodoPaymentRecord | string {
  const tax = payment?.tax ?? 0;
  const total = payment?.total_amount;
  if (payment?.status !== 'succeeded' || payment.subscription_id !== subscriptionId) return 'payment does not belong to this subscription';
  if (payment.currency !== 'USD') return 'payment is not in US dollars';
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(tax) || tax < 0 || total <= tax) return 'payment amount is not readable';
  const paid = Date.parse(payment.created_at);
  if (!Number.isFinite(paid)) return 'payment date is not readable';
  const paidAt = new Date(paid).toISOString();
  const base = total - tax;
  const periods = (Array.isArray(payment.service_periods) ? payment.service_periods : [])
    .filter((p: any) => p?.subscription_id == null || p.subscription_id === subscriptionId);
  const start = Date.parse(periods[0]?.starts_at), end = Date.parse(periods[0]?.ends_at);
  const days = periods.length === 1 ? (end - start) / DAY : 0;
  const term = TERM_IDS.find(t => days >= TERM_DAYS[t][0] && days <= TERM_DAYS[t][1]);
  const plan = term && PLAN_IDS.find(p => planAmountMinor(p, term) === base);
  const planChange = payment.charge_type === 'plan_change';
  // An upgrade charge can equal a plan price by chance, but it never extends
  // the paid month. A scheduled downgrade starting does.
  const extendsPaidTime = !paidThrough || end > new Date(paidThrough).getTime() + DAY;
  if (plan && (!planChange || extendsPaidTime))
    return { plan, kind: 'period', start: new Date(start).toISOString(), end: new Date(end).toISOString(), total, tax, paidAt };
  if (planChange) {
    const until = paidThrough && new Date(paidThrough).getTime() > paid ? paidThrough : new Date(paid + DAY).toISOString();
    return { plan: currentPlan, kind: 'adjustment', start: paidAt, end: until, total, tax, paidAt };
  }
  return term ? 'payment does not match a plan price' : 'payment does not cover a known billing period';
}

async function settlePayments(client: DodoClient, attempt: Attempt, subscriptionId: string, plan: PlanId, now: Date): Promise<number> {
  const orgId = attempt.organization_id;
  const db = supabaseAdmin();
  const { data: claims, error } = await db.from('dodo_payment_claims').select('payment_id,invoice_id')
    .eq('environment', attempt.environment).eq('attempt_id', attempt.id);
  if (error) throw new Error('Dodo payment lookup failed');
  const known = new Map((claims || []).map((c: any) => [String(c.payment_id), String(c.invoice_id)]));
  const succeeded = (await client.subscriptionPayments(subscriptionId))
    .filter(p => p?.status === 'succeeded' && dodoId(p.payment_id, 'pay'))
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  let applied = 0;
  let problem = false;
  for (const item of succeeded) {
    const refunded = item.refund_status ?? null;
    if (known.has(item.payment_id)) {
      if (refunded === 'full') await recordRefund(orgId, known.get(item.payment_id)!, item.payment_id);
      continue;
    }
    // The list leaves out tax and the paid period.
    const payment = await client.payment(item.payment_id);
    // Card checks and free-trial authorisations take no money.
    if (payment?.is_update_payment_method === true || payment?.total_amount === 0) continue;
    if ((payment?.refund_status ?? refunded) === 'full') continue;
    const sub = await getSubscription(orgId);
    const record = payment?.payment_id === item.payment_id
      ? readDodoPayment(payment, subscriptionId, plan, sub?.metadata?.dodoAttemptId === attempt.id ? sub.current_period_end : null)
      : 'payment is not readable';
    if (typeof record === 'string') {
      problem = true;
      await alertOperator('A Dodo payment needs review', { organizationId: orgId, paymentId: item.payment_id, reason: record });
      continue;
    }
    const { data: result, error: failure } = await db.rpc('settle_dodo_payment', {
      p_environment: attempt.environment, p_org: orgId, p_attempt: attempt.id, p_payment: item.payment_id,
      p_subscription: subscriptionId, p_plan: record.plan, p_kind: record.kind, p_start: record.start, p_end: record.end,
      p_total: record.total, p_tax: record.tax, p_paid_at: record.paidAt, p_now: now.toISOString(),
    });
    if (failure || !['applied', 'applied_overlap', 'duplicate'].includes(result)) throw new Error('Dodo payment could not be recorded');
    if (result === 'duplicate') continue;
    applied++;
    const amount = `USD ${(record.total / 100).toFixed(2)}`;
    await recordBillingEvent(orgId, 'payment_received', item.payment_id, `Paid ${amount} by card through Dodo.`);
    await notifyBilling(orgId, 'Payment received', record.kind === 'adjustment'
      ? `Your ${amount} card payment for the plan upgrade has been recorded.`
      : `Your ${amount} card payment has been recorded. Your ${PLAN_MAP[record.plan].name} plan is paid until ${shortDate(record.end)}.`,
    'SUCCESS', '/billing');
    if (result === 'applied_overlap') {
      await alertOperator('Two payments cover the same month; one may need a refund', { organizationId: orgId, paymentId: item.payment_id });
      await notifyBilling(orgId, 'We are checking a possible double payment',
        'Two payments cover the same month. Contact support so any extra charge can be refunded. Your access is not affected.', 'ALERT', '/billing');
    }
  }
  // Fail after recording the rest, so Dodo redelivers and the sweep reports it.
  if (problem) throw new Error('A Dodo payment needs review');
  return applied;
}

async function recordRefund(orgId: string, invoiceId: string, paymentId: string): Promise<void> {
  const { data, error } = await supabaseAdmin().from('billing_invoices').update({ status: 'refunded', raw_status: 'Refunded' })
    .eq('id', invoiceId).eq('organization_id', orgId).eq('status', 'paid').select('id').maybeSingle();
  if (error) throw new Error('Dodo refund could not be recorded');
  if (!data) return;
  await recordBillingEvent(orgId, 'payment_refunded', paymentId, 'A card payment was refunded through Dodo.');
  await notifyBilling(orgId, 'Payment refunded', 'Your card payment has been refunded. It can take a few days to reach your account.', 'INFO', '/billing');
}

async function observe(attempt: Attempt, s: any, plan: PlanId, now: Date): Promise<Observation> {
  const next = s.next_billing_date == null ? null : Date.parse(s.next_billing_date);
  if (next !== null && !Number.isFinite(next)) throw new Error('Dodo billing date is not readable');
  const { data, error } = await supabaseAdmin().rpc('observe_dodo_subscription', {
    p_environment: attempt.environment, p_org: attempt.organization_id, p_attempt: attempt.id, p_subscription: s.subscription_id,
    p_product: s.product_id, p_plan: plan, p_status: s.status, p_cancel_at_period_end: s.cancel_at_next_billing_date === true,
    p_next_billing_at: next === null ? null : new Date(next).toISOString(), p_now: now.toISOString(),
  });
  if (error || !data?.result) throw new Error('Dodo subscription could not be recorded');
  return data as Observation;
}

async function announce(orgId: string, attempt: Attempt, seen: Observation, s: any): Promise<void> {
  if (seen.result === 'bound') {
    await recordBillingEvent(orgId, 'dodo_subscription_started', s.subscription_id, 'Card subscription started through Dodo.');
    await notifyBilling(orgId, 'Card subscription set up', s.next_billing_date
      ? `Your card will be charged automatically. The next charge is on ${shortDate(s.next_billing_date)}.`
      : 'Your card will be charged automatically.', 'SUCCESS', '/billing');
  }
  if (seen.before === seen.after) return;
  const messages: Record<string, [string, string, string]> = {
    past_due: ['Card payment did not go through', 'Your workspace is read-only for three days. Update your card in Billing to restore full access. Your data is safe.', 'ALERT'],
    locked: ['Workspace locked', 'Your card payment is overdue. Nothing was deleted. Update your card in Billing to unlock your workspace.', 'ALERT'],
    cancelled: ['Subscription ended', 'Your card will not be charged again. All workspace data remains intact.', 'INFO'],
  };
  const message = messages[seen.after];
  if (!message) return;
  await recordBillingEvent(orgId, `dodo_${seen.after}`, `${attempt.id}:${new Date().toISOString().slice(0, 10)}`, message[0]);
  await notifyBilling(orgId, message[0], message[1], message[2], '/billing');
}

/** A customer can open the card page, pay with Paynow instead, and still finish
 * the card page. Move the first card charge to the end of the time already
 * paid for, so the same month is not charged twice. */
async function respectPaidTime(client: DodoClient, attempt: Attempt, s: any): Promise<any> {
  const sub = await getSubscription(attempt.organization_id);
  if (s.status !== 'active' || !hasDodoMandate(sub) || sub!.metadata?.dodoAttemptId !== attempt.id) return s;
  const covered = dodoCoveredTime(sub!);
  if (covered.kind !== 'paid' || !(Date.parse(covered.until!) > Date.parse(s.next_billing_date) + DAY)) return s;
  const { data: charged, error } = await supabaseAdmin().from('dodo_payment_claims').select('payment_id').eq('attempt_id', attempt.id).limit(1).maybeSingle();
  if (error) throw new Error('Dodo payment lookup failed');
  if (charged) return s;
  try {
    await client.setNextBillingDate(s.subscription_id, new Date(covered.until!).toISOString());
    const moved = await client.subscription(s.subscription_id);
    if (Math.abs(Date.parse(moved?.next_billing_date) - Date.parse(covered.until!)) <= DAY) return moved;
  } catch (e) { console.error('[dodo]', e); }
  // Tried again on every sync until the first charge.
  await alertOperator('A card may be charged for time already paid through Paynow', { organizationId: attempt.organization_id, subscriptionId: s.subscription_id });
  return s;
}

/** Bring one subscription up to date. `expectedOrg` stops a browser from
 * syncing another workspace's subscription. */
export async function syncDodoSubscription(subscriptionId: string, options: { expectedOrg?: string; now?: Date } = {}): Promise<'synced' | 'ignored'> {
  const now = options.now || new Date();
  const { cfg, client } = connection();
  let s = await client.subscription(subscriptionId);
  if (s?.subscription_id !== subscriptionId) throw new Error('Dodo returned another subscription');
  const attemptId = s.metadata?.myla_attempt_id;
  // The Dodo account may sell other things: leave those subscriptions alone.
  if (typeof attemptId !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(attemptId)) return 'ignored';
  const { data, error } = await attempts().select(ATTEMPT_COLUMNS).eq('id', attemptId).eq('environment', cfg.environment).maybeSingle();
  if (error) throw new Error('Dodo subscription lookup failed');
  if (!data || (options.expectedOrg && data.organization_id !== options.expectedOrg)) return 'ignored';
  const attempt = data as Attempt;
  const product = dodoPlanForProduct(cfg.byTerm, s.product_id);
  if (!product || s.quantity !== 1 || s.on_demand === true || !dodoRepeatsEvery(s, TERMS[product.term].months)) {
    await alertOperator('A Dodo subscription does not match a MYLA plan', { organizationId: attempt.organization_id, subscriptionId });
    throw new Error('Dodo subscription does not match a MYLA plan');
  }
  const { plan, term } = product;

  if (!attempt.subscription_id) {
    const first = await observe(attempt, s, plan, now);
    if (first.result === 'unbound') return 'synced';
    if (first.result === 'duplicate_mandate') {
      // Stop the extra one from renewing. Anything already charged is refunded by hand.
      const stopped = s.cancel_at_next_billing_date === true || await client.setCancelAtPeriodEnd(subscriptionId, true).then(() => true, () => false);
      await alertOperator(`A workspace has two Dodo subscriptions; ${stopped ? 'the second will not renew' : 'cancel the second'}, and refund it if it was charged`, { organizationId: attempt.organization_id, subscriptionId });
      await recordBillingEvent(attempt.organization_id, 'double_billing_alert', subscriptionId, 'A second card subscription was started for this workspace.');
      await notifyBilling(attempt.organization_id, 'You have two card subscriptions',
        'A second card subscription was started for this workspace. Contact support so any extra charge can be refunded.', 'ALERT', '/billing');
      return 'synced';
    }
    await announce(attempt.organization_id, attempt, first, s);
  }
  s = await respectPaidTime(client, attempt, s);
  // Record payments before applying deadlines, so a late sync never locks a
  // workspace that has already paid.
  let paymentError: unknown = null;
  try { await settlePayments(client, attempt, subscriptionId, plan, now); } catch (e) { paymentError = e; }
  if (paymentError) throw paymentError;
  await announce(attempt.organization_id, attempt, await observe(attempt, s, plan, now), s);
  await followTerm(attempt, s, term, now);
  return 'synced';
}

/** Finish a scheduled change of billing period, and warn before a large renewal. */
async function followTerm(attempt: Attempt, s: any, term: BillingTerm, now: Date): Promise<void> {
  const sub = await getSubscription(attempt.organization_id);
  if (!hasDodoMandate(sub) || sub!.metadata?.dodoAttemptId !== attempt.id) return;
  const metadata = { ...(sub!.metadata || {}) };
  const next = Date.parse(s.next_billing_date), before = JSON.stringify(metadata);
  if (metadata.pendingTerm && (metadata.pendingTerm === term || Date.parse(metadata.pendingTermAt) < now.getTime() - 2 * DAY)) {
    delete metadata.pendingTerm; delete metadata.pendingTermAt;
  }
  const charged: BillingTerm = metadata.pendingTerm || term;
  const remind = charged !== 'MONTHLY' && s.status === 'active' && s.cancel_at_next_billing_date !== true
    && next > now.getTime() && next < now.getTime() + 7 * DAY && metadata.renewalReminderFor !== s.next_billing_date;
  if (remind) metadata.renewalReminderFor = s.next_billing_date;
  if (JSON.stringify(metadata) === before) return;
  const { error } = await supabaseAdmin().from('billing_subscriptions').update({ metadata }).eq('organization_id', attempt.organization_id);
  if (error) throw new Error('The billing period could not be recorded');
  if (remind) await notifyBilling(attempt.organization_id, 'Your subscription renews soon',
    `Your card will be charged USD ${(planAmountMinor(sub!.pending_plan_id || sub!.plan_id, charged) / 100).toFixed(2)} plus any tax on ${shortDate(s.next_billing_date)}. You can change your plan or cancel in Billing before then.`, 'WARNING', '/billing');
}

/** Before opening Paynow, check that the customer has not just finished the
 * card page. Paynow must still work if Dodo cannot be reached. */
export async function confirmNoCardCheckout(orgId: string): Promise<void> {
  if (!dodoLiveConfig().connected) return;
  try { await recoverDodoCheckout(orgId); } catch (e) { console.error('[dodo]', e); }
}

/** Find a finished checkout whose webhook has not arrived. */
export async function recoverDodoCheckout(orgId: string, now = new Date()): Promise<boolean> {
  const { cfg, client } = connection();
  const open = (await openAttempts(orgId, cfg.environment)).find(a => !a.subscription_id);
  if (!open) return false;
  const created = new Date(open.created_at);
  const found = (await client.subscriptionsSince(new Date(created.getTime() - 60_000)))
    .filter(s => s?.metadata?.myla_attempt_id === open.id && dodoId(s.subscription_id, 'sub'));
  for (const s of found) await syncDodoSubscription(s.subscription_id, { expectedOrg: orgId, now });
  if (!found.length && now.getTime() - created.getTime() > SESSION_MS + DAY / 24) await closeUnusedAttempt(open.id);
  return found.length > 0;
}

export async function processDodoWebhook(data: { payment_id?: string; subscription_id?: string }): Promise<void> {
  let subscriptionId: unknown = data.subscription_id;
  if (!subscriptionId && dodoId(data.payment_id, 'pay')) subscriptionId = (await connection().client.payment(data.payment_id))?.subscription_id;
  // One-off payments and account events have no subscription to update.
  if (dodoId(subscriptionId, 'sub')) await syncDodoSubscription(subscriptionId);
}

async function mandate(sub: BillingSubscription) {
  if (!hasDodoMandate(sub)) billingError('This workspace has no active card subscription.', 409);
  const { cfg, client } = connection();
  const attempt = await boundAttempt(sub, cfg.environment);
  return { cfg, client, attempt, subscriptionId: attempt.subscription_id! };
}

/** Schedule or undo cancellation, and confirm it with Dodo before saying so. */
export async function setDodoCancellation(sub: BillingSubscription, cancel: boolean): Promise<BillingSubscription | null> {
  const { client, subscriptionId } = await mandate(sub);
  try {
    await client.setCancelAtPeriodEnd(subscriptionId, cancel).catch(e => { if (e.rejected) throw e; });
    const s = await client.subscription(subscriptionId);
    const ended = ['cancelled', 'expired', 'failed'].includes(s?.status);
    if (s?.subscription_id !== subscriptionId || (cancel ? !ended && s.cancel_at_next_billing_date !== true : ended || s.cancel_at_next_billing_date !== false))
      billingError('The card payment service has not confirmed this change. Refresh Billing and try again.', 502);
  } catch (e) { dodoFailure(e); }
  await syncDodoSubscription(subscriptionId, { expectedOrg: sub.organization_id });
  await recordBillingEvent(sub.organization_id, cancel ? 'cancellation_requested' : 'cancellation_withdrawn', new Date().toISOString(),
    cancel ? 'Owner/Admin cancelled the card subscription at period end.' : 'Owner/Admin kept the card subscription.');
  return getSubscription(sub.organization_id);
}

export async function dodoCardUpdateUrl(sub: BillingSubscription, billingUrl: string): Promise<{ url: string }> {
  const { client, subscriptionId } = await mandate(sub);
  try { return { url: await client.updateCardUrl(subscriptionId, `${billingUrl}?card=return`) }; } catch (e) { return dodoFailure(e); }
}

/** Upgrades start now. Downgrades and a new billing period start at the next
 * billing date, so no paid time is lost and nothing is charged early. */
export async function changeDodoPlan(sub: BillingSubscription, toPlan: PlanId, toTerm?: BillingTerm): Promise<{ message: string }> {
  const { cfg, client, attempt, subscriptionId } = await mandate(sub);
  const current = dodoPlanForProduct(cfg.byTerm, attempt.product_id);
  if (!current) billingError('Your subscription has just changed. Refresh Billing and try again.', 409);
  const newTerm = toTerm && toTerm !== current.term ? toTerm : null;
  const direction = planChangeDirection(sub.plan_id, toPlan);
  if (direction === 'same' && !newTerm) billingError(toTerm ? 'That is already your billing period.' : 'That is already the current plan.', 409);
  if (direction !== 'same' && newTerm) billingError('Change your package and your billing period one at a time.', 409);
  if (sub.status !== 'active' || sub.cancelled_at) billingError('Plan changes are available while your subscription is active.', 409);
  if (sub.pending_plan_id || sub.metadata?.pendingTerm) billingError('Cancel the scheduled change first.', 409);
  const term = newTerm || current.term;
  const productId = newTerm ? termProduct(cfg, toPlan, term) : cfg.byTerm[term][toPlan];
  // Before the first charge Dodo would bill a full month straight away.
  const { data: paid, error } = await supabaseAdmin().from('dodo_payment_claims').select('payment_id').eq('attempt_id', attempt.id).limit(1).maybeSingle();
  if (error) throw new Error('Dodo payment lookup failed');
  if (!paid) billingError('You can change plan after your first card payment.', 409);
  // One request at a time, so a double click cannot charge an upgrade twice.
  const now = new Date();
  const { data: lock, error: lockError } = await attempts().update({ plan_change_requested_at: now.toISOString() }).eq('id', attempt.id)
    .or(`plan_change_requested_at.is.null,plan_change_requested_at.lt.${new Date(now.getTime() - 15 * 60_000).toISOString()}`).select('id').maybeSingle();
  if (lockError) throw new Error('Could not start the plan change');
  if (!lock) billingError('A plan change is already being processed. Refresh Billing in a few minutes.', 409);
  try {
    if (!validDodoProduct(await client.product(productId), productId, planAmountMinor(toPlan, term), TERMS[term].months)) billingError('Card payments for this plan are not available right now.', 503);
    const s = await client.subscription(subscriptionId);
    if (s?.status !== 'active' || s.product_id !== attempt.product_id) billingError('Your subscription has just changed. Refresh Billing and try again.', 409);
    await client.changePlan(subscriptionId, productId, direction === 'upgrade' ? 'upgrade' : 'downgrade');
  } catch (e) {
    // Dodo refused, or was never asked: safe to try again straight away.
    if (!(e instanceof DodoRequestError) || e.rejected) await attempts().update({ plan_change_requested_at: null }).eq('id', attempt.id);
    dodoFailure(e);
  }
  await recordBillingEvent(sub.organization_id, 'plan_change_requested', now.toISOString(), newTerm
    ? `${TERMS[current.term].label} → ${TERMS[newTerm].label} requested on the card subscription.` : `${planLabel(sub.plan_id)} → ${planLabel(toPlan)} requested on the card subscription.`);
  if (newTerm) {
    const { error: saveError } = await supabaseAdmin().from('billing_subscriptions')
      .update({ metadata: { ...(sub.metadata || {}), pendingTerm: newTerm, pendingTermAt: attempt.next_billing_at || sub.current_period_end } }).eq('organization_id', sub.organization_id);
    await attempts().update({ plan_change_requested_at: null }).eq('id', attempt.id);
    if (saveError) throw new Error('The change was scheduled but could not be shown here');
    return { message: `${TERMS[newTerm].label} billing starts at your next billing date. Nothing is charged today.` };
  }
  if (direction === 'downgrade') {
    const { error: saveError } = await supabaseAdmin().from('billing_subscriptions')
      .update({ pending_plan_id: toPlan, pending_plan_effective_at: attempt.next_billing_at || sub.current_period_end }).eq('organization_id', sub.organization_id);
    await attempts().update({ plan_change_requested_at: null }).eq('id', attempt.id);
    if (saveError) throw new Error('The plan change was scheduled but could not be shown here');
    return { message: `${planLabel(toPlan)} starts at your next billing date. Your current plan stays active until then.` };
  }
  await syncDodoSubscription(subscriptionId, { expectedOrg: sub.organization_id }).catch(e => console.error('[dodo]', e));
  const next = await getSubscription(sub.organization_id);
  return { message: next?.plan_id === toPlan ? `${planLabel(toPlan)} is active now.` : 'Your upgrade is being processed. It appears here once the card payment succeeds.' };
}

export async function cancelDodoPlanChange(sub: BillingSubscription): Promise<{ message: string }> {
  const { client, subscriptionId } = await mandate(sub);
  if (!sub.pending_plan_id && !sub.metadata?.pendingTerm) billingError('No scheduled plan change to cancel.', 404);
  const { pendingTerm: _term, pendingTermAt: _at, ...metadata } = sub.metadata || {};
  try { await client.cancelScheduledPlanChange(subscriptionId); }
  catch (e) { if (!(e instanceof DodoRequestError && e.status === 404)) dodoFailure(e); }
  const { error } = await supabaseAdmin().from('billing_subscriptions')
    .update({ pending_plan_id: null, pending_plan_effective_at: null, metadata }).eq('organization_id', sub.organization_id);
  if (error) throw new Error('The plan change was cancelled but could not be shown here');
  await recordBillingEvent(sub.organization_id, 'plan_change_cancelled', new Date().toISOString(), 'Scheduled card plan change was cancelled.');
  return { message: 'Plan change cancelled. Your current plan is unchanged.' };
}

/** Daily safety net: catches lost webhooks and applies overdue deadlines. */
export async function sweepDodoSubscriptions(now = new Date()): Promise<{ synced: number; errors: number }> {
  const result = { synced: 0, errors: 0 };
  const cfg = dodoLiveConfig();
  if (!cfg.connected) return result;
  const db = supabaseAdmin();
  const [open, live] = await Promise.all([
    attempts().select('organization_id').eq('environment', cfg.environment).neq('state', 'closed').is('subscription_id', null),
    db.from('billing_subscriptions').select('*').eq('gateway', 'dodo').neq('status', 'cancelled'),
  ]);
  if (open.error || live.error) throw new Error('Dodo sweep lookup failed');
  const jobs = [
    ...(open.data || []).map((a: any) => () => recoverDodoCheckout(String(a.organization_id), now)),
    ...(live.data || []).map((sub: any) => async () => {
      const attempt = await boundAttempt(sub as BillingSubscription, cfg.environment);
      return syncDodoSubscription(attempt.subscription_id!, { expectedOrg: String(sub.organization_id), now });
    }),
  ];
  for (const job of jobs) {
    try { await job(); result.synced++; } catch (e) { result.errors++; console.error('[dodo-sweep]', e); }
  }
  return result;
}

/** Paynow is for Zimbabwe. Elsewhere it is only a stand-in while cards are off,
 * so that nobody is left without a way to pay. */
export function paynowAllowed(country: string | null): boolean {
  return isZimbabwe(country) || !dodoLiveConfig().ready;
}

export type PublicDodo = {
  available: boolean; paynow: boolean; checkoutOpen: boolean; mandate: boolean; providerStatus: string | null; nextChargeAt: string | null;
  cancelAtPeriodEnd: boolean; firstChargeAt: string | null; canChangePlan: boolean; needsCard: boolean;
  term: BillingTerm | null; terms: BillingTerm[]; pendingTerm: BillingTerm | null; pendingTermAt: string | null;
};
/** What the Billing page may show. Never fails: other payment options must still load. */
export async function publicDodo(sub: BillingSubscription | null, country: string | null): Promise<PublicDodo> {
  const cfg = dodoLiveConfig();
  const active = hasDodoMandate(sub);
  let attempt: Attempt | null = null;
  if (sub && active) attempt = await boundAttempt(sub, cfg.environment).catch(() => null);
  const open = sub && !active && cfg.connected ? await openAttempts(sub.organization_id, cfg.environment).catch(() => []) : [];
  return {
    available: cfg.ready, paynow: paynowAllowed(country), mandate: active,
    checkoutOpen: open.some(a => a.state === 'session_open' && !a.subscription_id && Date.now() - new Date(a.created_at).getTime() < SESSION_MS),
    providerStatus: attempt?.provider_status || null, nextChargeAt: attempt?.next_billing_at || null,
    cancelAtPeriodEnd: Boolean(attempt?.cancel_at_period_end),
    firstChargeAt: sub && !active ? dodoCoveredTime(sub).until : null,
    canChangePlan: Boolean(active && sub?.status === 'active' && sub.metadata?.lastPaidGateway === 'dodo' && !sub.cancelled_at),
    term: attempt ? dodoPlanForProduct(cfg.byTerm, attempt.product_id)?.term || null : null,
    terms: TERM_IDS.filter(t => t === 'MONTHLY' || (longTermsEnabled() && PLAN_IDS.every(p => dodoPlanForProduct(cfg.byTerm, cfg.byTerm[t][p])?.term === t))),
    pendingTerm: active ? sub?.metadata?.pendingTerm || null : null, pendingTermAt: active ? sub?.metadata?.pendingTermAt || null : null,
    needsCard: Boolean(active && ['on_hold', 'past_due', 'paused'].includes(attempt?.provider_status || '')),
  };
}
