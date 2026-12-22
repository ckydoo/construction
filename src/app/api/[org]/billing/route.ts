import { NextResponse } from 'next/server';
import { billingAdmin, billingConfigPublic, billingFailure, billingMutationError } from '@/lib/billing-api';
import {
  baseUrl, billingConfig, getInvoices, getSubscription, invoiceGateway, iso, notifyBilling,
  getOrgCountryText, publicBilling, recordBillingEvent, upsertSubscription,
} from '@/lib/billing';
import { cancelSubscription, createSubscriptionInvoice, startNoCardTrial } from '@/lib/billing-lifecycle';
import { cancelOpenPlanChange, requestPlanChange } from '@/lib/billing-plan-change';
import { confirmNoPaynowPayment, PAYMENT_CONFIRMED } from '@/lib/paynow-billing';
import { revokeDpoCard } from '@/lib/dpo-billing';
import { TERMS, TERM_IDS, PLAN_IDS, isPlanId, isTerm, longTermsEnabled, planAmountMinor, termOf } from '@/lib/billing-plans';
import { canChoosePlan, hasProviderCheckout, CHECKOUT_SWITCH_BLOCKED } from '@/lib/billing-checkout-safety';
import { cancelDodoPlanChange, changeDodoPlan, hasDodoMandate, publicDodo, setDodoCancellation } from '@/lib/dodo-billing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ org: string }> };

/** Billing periods on offer, with prices, for the package cards. */
function termChoices(sub: Awaited<ReturnType<typeof getSubscription>>, card: Awaited<ReturnType<typeof publicDodo>>) {
  const term = card.term || termOf(sub?.metadata);
  // Someone already on a longer period keeps seeing it if the offer is off.
  const offered = TERM_IDS.filter(t => t === 'MONTHLY' || t === term || longTermsEnabled());
  return {
    term,
    terms: offered.map(id => ({ id, ...TERMS[id], prices: Object.fromEntries(PLAN_IDS.map(p => [p, planAmountMinor(p, id) / 100])) })),
  };
}

export async function GET(_req: Request, { params }: Ctx) {
  const { org } = await params;
  const { a, error } = await billingAdmin(org); if (error) return error;
  try {
    const [billing, subscription, invoices, country] = await Promise.all([
      publicBilling(a.orgId, a.role), getSubscription(a.orgId), getInvoices(a.orgId, 36), getOrgCountryText(a.orgId),
    ]);
    const card = await publicDodo(subscription, country);
    return NextResponse.json({ billing: { ...billing, canChoosePlan: canChoosePlan(subscription), ...termChoices(subscription, card) }, card, subscription, invoices, config: billingConfigPublic() },
      { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) { return billingFailure(e); }
}

export async function POST(req: Request, { params }: Ctx) {
  const { org } = await params;
  const { a, error } = await billingAdmin(org); if (error) return error;
  const blocked = billingMutationError(); if (blocked) return blocked;
  try {
    const b = await req.json();
    const action = String(b.action || '');
    const sub = await getSubscription(a.orgId);
    if (!sub) return NextResponse.json({ error: 'Billing subscription not found.' }, { status: 404 });
    if (hasDodoMandate(sub)) {
      if (action === 'setGatewayPreference' || action === 'setPaynowPreference')
        return NextResponse.json({ error: 'Cancel your card subscription before changing how you pay.' }, { status: 409 });
      if (action === 'changePlan') {
        if (!isPlanId(b.planId)) return NextResponse.json({ error: 'Choose Starter, Pro or Enterprise.' }, { status: 400 });
        return NextResponse.json({ ok: true, ...await changeDodoPlan(sub, b.planId) });
      }
      if (action === 'changeTerm') {
        if (!isTerm(b.term)) return NextResponse.json({ error: 'Choose monthly, quarterly or annual.' }, { status: 400 });
        return NextResponse.json({ ok: true, ...await changeDodoPlan(sub, sub.plan_id, b.term) });
      }
      if (action === 'cancelPlanChange') return NextResponse.json({ ok: true, ...await cancelDodoPlanChange(sub) });
      if (action === 'cancel' || action === 'keepSubscription') {
        const subscription = await setDodoCancellation(sub, action === 'cancel');
        return NextResponse.json({ ok: true, subscription, message: action === 'cancel'
          ? 'Your card will not be charged again. You keep access until the end of the time already covered.'
          : 'Your subscription will continue and your card will be charged as usual.' });
      }
    }

    if (sub.gateway === 'dodo' && ['changePlan', 'cancelPlanChange'].includes(action))
      return NextResponse.json({ error: 'Restart your subscription before changing plan.' }, { status: 409 });

    if (action === 'selectPlan') {
      if (!isPlanId(b.planId)) return NextResponse.json({ error: 'Choose Starter, Pro or Enterprise.' }, { status: 400 });
      if (sub.status !== 'trial_required') return NextResponse.json({ error: 'Choose a plan before starting the no-card trial.' }, { status: 409 });
      const next = await upsertSubscription(a.orgId, { plan_id: b.planId });
      return NextResponse.json({ ok: true, subscription: next });
    }

    if (action === 'startTrial') {
      const planId = b.planId && isPlanId(b.planId) ? b.planId : sub.plan_id;
      const next = await startNoCardTrial(sub, planId, a.email);
      return NextResponse.json({ ok: true, subscription: next, message: '7-day no-card trial started.' });
    }

    if (action === 'setGatewayPreference' || action === 'setPaynowPreference') {
      // New UI sends `gateway`; the legacy action name is retained for DPO QA.
      const requested = action === 'setGatewayPreference'
        ? String(b.gateway || (b.useDpo === true ? 'dpo' : b.usePaynow === false ? 'dpo' : 'paynow'))
        : (b.usePaynow === false ? 'dpo' : 'paynow');
      const preference = requested.toLowerCase() === 'dpo' ? 'dpo' : 'paynow';
      const cfg = billingConfig();
      if (preference === 'dpo' && !cfg.dpoReady)
        return NextResponse.json({ error: 'DPO fallback credentials are not configured; Paynow remains the primary gateway.' }, { status: 409 });
      if (!['trial_required','trialing','grace'].includes(sub.status) || sub.last_payment_at)
        return NextResponse.json({ error: 'The payment rail can only be selected before the first paid period.' }, { status: 409 });
      const invoices = await getInvoices(a.orgId, 100);
      const prepay = invoices.find(i => i.status === 'pending'
        && i.metadata?.prepayAfterTrial === true && i.metadata?.invoiceKind !== 'plan_adjustment');
      const proposed = { ...sub, paynow_preferred: preference === 'paynow',
        metadata: { ...(sub.metadata || {}), gatewayPreference: preference } };
      // Check before updating the preference: changing it must not silently
      // strand a still-payable checkout on the old provider.
      if (prepay && prepay.gateway !== invoiceGateway(proposed) && hasProviderCheckout(prepay))
        return NextResponse.json({ error: CHECKOUT_SWITCH_BLOCKED }, { status: 409 });
      const next = await upsertSubscription(a.orgId, {
        paynow_preferred: proposed.paynow_preferred, metadata: proposed.metadata,
      });
      // An uninitiated prepay invoice may be moved to the selected rail.
      if (prepay) {
        await createSubscriptionInvoice(next, prepay.period_start, {
          renewal: false, email: a.email,
          metadata: {
            ...prepay.metadata, prepayAfterTrial: true,
            invoiceKind: 'subscription_prepay',
            trialEndsAt: prepay.metadata?.trialEndsAt || prepay.period_start,
          },
        });
      }
      await recordBillingEvent(a.orgId, 'gateway_preference_changed', iso(new Date()),
        preference === 'dpo' ? 'DPO Pay fallback selected before first payment; Paynow remains the default.' : 'Paynow primary rail confirmed before first payment.');
      return NextResponse.json({ ok: true, subscription: next });
    }

    // An open payment page may already have been paid for the current plan.
    if (['changePlan', 'cancelPlanChange'].includes(action) && (await confirmNoPaynowPayment(a.orgId, baseUrl(req))).paid)
      return NextResponse.json({ ok: true, paid: true, message: `${PAYMENT_CONFIRMED} Check your plan before you change it.` });

    if (action === 'changePlan') {
      const result = await requestPlanChange(sub, b.planId, {
        userId: a.userId, email: a.email, name: a.name, orgSlug: a.orgSlug,
      });
      return NextResponse.json({
        ok: true, ...result,
        subscription: await getSubscription(a.orgId),
        invoices: await getInvoices(a.orgId, 36),
      });
    }

    if (action === 'cancelPlanChange') {
      const result = await cancelOpenPlanChange(a.orgId, {
        userId: a.userId, email: a.email, name: a.name, orgSlug: a.orgSlug,
      });
      return NextResponse.json({
        ok: true, ...result,
        subscription: await getSubscription(a.orgId),
        invoices: await getInvoices(a.orgId, 36),
      });
    }

    if (action === 'cancel') {
      const next = await cancelSubscription(sub);
      await revokeDpoCard(sub);
      return NextResponse.json({ ok: true, subscription: next });
    }

    if (action === 'contactSales') {
      await upsertSubscription(a.orgId, {
        metadata: { ...(sub.metadata || {}), contactSalesRequestedAt: new Date().toISOString() },
      });
      await recordBillingEvent(a.orgId, 'enterprise_contact_sales', iso(new Date()), 'Owner/Admin requested Enterprise onboarding assistance.');
      await notifyBilling(a.orgId, 'Enterprise request recorded',
        'Our team will contact you about onboarding, custom branding and priority support. No payment details are requested here.', 'INFO', '/billing');
      return NextResponse.json({ ok: true, message: 'Enterprise request recorded. Our team will contact you.' });
    }

    return NextResponse.json({ error: 'Unknown billing action.' }, { status: 400 });
  } catch (e) { return billingFailure(e); }
}
