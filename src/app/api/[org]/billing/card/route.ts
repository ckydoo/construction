import { NextResponse } from 'next/server';
import { billingAdmin, billingFailure, billingMutationError } from '@/lib/billing-api';
import { baseUrl, getSubscription } from '@/lib/billing';
import { dodoCardUpdateUrl, recoverDodoCheckout, startDodoSubscription, syncDodoSubscription } from '@/lib/dodo-billing';
import { isPlanId, isTerm } from '@/lib/billing-plans';
import { confirmNoPaynowPayment, PAYMENT_CONFIRMED } from '@/lib/paynow-billing';
import { dodoId } from '@/lib/dodo-client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
type Ctx = { params: Promise<{ org: string }> };

/** Card subscriptions: start one, update the card, or refresh after checkout. */
export async function POST(req: Request, { params }: Ctx) {
  const { org } = await params;
  const { a, error } = await billingAdmin(org); if (error) return error;
  const blocked = billingMutationError(); if (blocked) return blocked;
  try {
    const b = await req.json();
    const sub = await getSubscription(a.orgId);
    if (!sub) return NextResponse.json({ error: 'Billing subscription not found.' }, { status: 404 });
    const billingUrl = `${baseUrl(req)}/${encodeURIComponent(a.orgSlug)}/billing`;

    if (b.action === 'subscribe') {
      if (b.agreeRecurring !== true)
        return NextResponse.json({ error: 'Confirm that your card can be charged automatically.' }, { status: 400 });
      if (b.planId !== undefined && !isPlanId(b.planId))
        return NextResponse.json({ error: 'Choose Starter, Pro or Enterprise.' }, { status: 400 });
      if (b.term !== undefined && !isTerm(b.term))
        return NextResponse.json({ error: 'Choose monthly, quarterly or annual.' }, { status: 400 });
      if ((await confirmNoPaynowPayment(a.orgId, baseUrl(req))).paid)
        return NextResponse.json({ ok: true, paid: true, message: PAYMENT_CONFIRMED });
      return NextResponse.json({ ok: true, ...await startDodoSubscription({ sub, planId: b.planId, term: b.term, email: a.email, name: a.name || a.email, billingUrl }) });
    }
    if (b.action === 'updateCard') return NextResponse.json({ ok: true, ...await dodoCardUpdateUrl(sub, billingUrl) });
    if (b.action === 'refresh') {
      // The ID comes from the return link, so it is only a hint: the sync checks
      // with Dodo that the subscription belongs to this workspace.
      if (dodoId(b.subscriptionId, 'sub')) await syncDodoSubscription(b.subscriptionId, { expectedOrg: a.orgId });
      else await recoverDodoCheckout(a.orgId);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: 'Unknown card action.' }, { status: 400 });
  } catch (e) { return billingFailure(e); }
}
