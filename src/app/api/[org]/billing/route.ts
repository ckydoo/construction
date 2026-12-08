import { NextResponse } from 'next/server';
import { billingAdmin, billingConfigPublic, billingFailure, billingMutationError } from '@/lib/billing-api';
import {
  billingConfig, getInvoices, getSubscription, invoiceGateway, iso, notifyBilling,
  publicBilling, recordBillingEvent, upsertSubscription,
} from '@/lib/billing';
import { cancelSubscription, createSubscriptionInvoice, startNoCardTrial } from '@/lib/billing-lifecycle';
import { cancelOpenPlanChange, requestPlanChange } from '@/lib/billing-plan-change';
import { revokeDpoCard } from '@/lib/dpo-billing';
import { isPlanId } from '@/lib/billing-plans';
import { hasProviderCheckout, CHECKOUT_SWITCH_BLOCKED } from '@/lib/billing-checkout-safety';
import { dodoLiveConfig } from '@/lib/dodo-live-config';
import { createDodoLiveClient } from '@/lib/dodo-provider';
import { dodoLiveBillingStore } from '@/lib/dodo-live-billing-store';
import { cancelDodoAtPeriodEnd } from '@/lib/dodo-live-cancellation';
import { supabaseAdmin } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ org: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { org } = await params;
  const { a, error } = await billingAdmin(org); if (error) return error;
  try {
    const [billing, subscription, invoices] = await Promise.all([
      publicBilling(a.orgId, a.role), getSubscription(a.orgId), getInvoices(a.orgId, 36),
    ]);
    return NextResponse.json({ billing, subscription, invoices, config: billingConfigPublic() },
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
    // Legacy actions cannot safely switch or cancel a Dodo mandate.
    if (sub.gateway === 'dodo' && ['setGatewayPreference','setPaynowPreference','changePlan','cancelPlanChange'].includes(action))
      return NextResponse.json({ error: 'This subscription requires Dodo reconciliation before changes can be made.' }, { status: 409 });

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
      if (sub.gateway === 'dodo') {
        const cfg = dodoLiveConfig();
        if (!cfg.ready) return NextResponse.json({error:'Dodo cancellation is not configured.'},{status:503});
        const {data,error} = await supabaseAdmin().from('dodo_checkout_attempts')
          .select('id,organization_id,product_id,subscription_id').eq('organization_id',a.orgId)
          .eq('environment','live').in('state',['session_open','active']).maybeSingle();
        if (error || !data?.subscription_id) return NextResponse.json({error:'The Dodo subscription needs reconciliation before cancellation.'},{status:409});
        await cancelDodoAtPeriodEnd({id:data.id,organizationId:a.orgId,productId:data.product_id,subscriptionId:data.subscription_id},createDodoLiveClient(cfg.apiKey),dodoLiveBillingStore());
        return NextResponse.json({ok:true,subscription:await getSubscription(a.orgId),message:'Cancellation is scheduled at the end of the paid period.'});
      }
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
