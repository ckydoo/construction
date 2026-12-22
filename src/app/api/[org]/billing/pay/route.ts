import { NextResponse } from 'next/server';
import { billingAdmin, billingFailure, billingMutationError } from '@/lib/billing-api';
import { baseUrl, getInvoices, getOrgCountryText, getSubscription } from '@/lib/billing';
import { canChoosePlan, invoiceIsPayable, PLAN_CHOICE_CLOSED } from '@/lib/billing-checkout-safety';
import { invoiceForChosenPlan } from '@/lib/billing-plan-change';
import { isPlanId, isTerm, longTermsEnabled, termOf } from '@/lib/billing-plans';
import { confirmNoCardCheckout, paynowAllowed } from '@/lib/dodo-billing';
import { reopenInvoiceForCheckout, startPaynowPeriod } from '@/lib/billing-lifecycle';
import { startDpoCheckout } from '@/lib/dpo-billing';
import { checkOpenPaynowPages, confirmNoPaynowPayment, PAYMENT_CONFIRMED, startPaynowCheckout } from '@/lib/paynow-billing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ org: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { org } = await params;
  const { a, error } = await billingAdmin(org); if (error) return error;
  const blocked = billingMutationError(); if (blocked) return blocked;
  try {
    const b = await req.json();
    if (b.planId !== undefined && !isPlanId(b.planId))
      return NextResponse.json({ error: 'Choose Starter, Pro or Enterprise.' }, { status: 400 });
    if (b.term !== undefined && !isTerm(b.term))
      return NextResponse.json({ error: 'Choose monthly, quarterly or annual.' }, { status: 400 });
    // Back from Paynow: record the payment without waiting for the notification.
    if (b.check === true) {
      const { paid } = await checkOpenPaynowPages(a.orgId, baseUrl(req));
      return NextResponse.json({ ok: true, paid });
    }
    const earlier = await confirmNoPaynowPayment(a.orgId, baseUrl(req));
    if (earlier.paid) return NextResponse.json({ ok: true, paid: true, message: PAYMENT_CONFIRMED });
    await confirmNoCardCheckout(a.orgId);
    const sub = await getSubscription(a.orgId);
    if (!sub) return NextResponse.json({ error: 'Billing subscription not found.' }, { status: 404 });
    let invoices = await getInvoices(a.orgId, 100);
    const allowed = paynowAllowed(await getOrgCountryText(a.orgId));
    let found = b.start === true ? invoices.find(i => invoiceIsPayable(i, invoices)) : invoices.find(i => i.id === String(b.invoiceId || ''));
    // An upgrade adjustment can only be paid where it was created.
    const onDpo = Boolean(found && (found.metadata?.dpo || ['dpo', 'mock'].includes(found.gateway)));
    if (!allowed && !onDpo && found?.metadata?.invoiceKind !== 'plan_adjustment')
      return NextResponse.json({ error: 'Paynow is for companies in Zimbabwe. Subscribe by card in Billing, or check your country in Settings.' }, { status: 409 });
    if (b.start === true && !found) {
      found = await startPaynowPeriod(sub, a.email);
      invoices = await getInvoices(a.orgId, 100);
    }
    if (!found) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 });
    if (!['dpo','mock','paynow'].includes(found.gateway))
      return NextResponse.json({ error: 'This invoice is not a Paynow/DPO invoice.' }, { status: 400 });
    // Overdue and declined invoices stay payable: paying one unlocks the workspace.
    if (isPlanId(b.planId) && b.planId !== found.plan_id && (found.metadata?.invoiceKind === 'plan_adjustment' || !canChoosePlan(sub)))
      return NextResponse.json({ error: PLAN_CHOICE_CLOSED }, { status: 409 });
    const adjustment = found.metadata?.invoiceKind === 'plan_adjustment';
    if (isTerm(b.term) && !adjustment && b.term !== 'MONTHLY' && b.term !== termOf(found.metadata) && !longTermsEnabled())
      return NextResponse.json({ error: 'Only monthly payment is available right now.' }, { status: 409 });
    let invoice = await reopenInvoiceForCheckout(found, sub, invoices);
    if (!adjustment) invoice = await invoiceForChosenPlan(invoice, isPlanId(b.planId) ? b.planId : invoice.plan_id, isTerm(b.term) ? b.term : undefined);
    // Invoice metadata is authoritative: Paynow is primary, while DPO/webhook
    // fallback invoices (including the local mock) retain their own rail.
    const dpoInvoice = Boolean(invoice.metadata?.dpo)
      || invoice.gateway === 'dpo' || invoice.gateway === 'mock';
    const result = await (dpoInvoice
      ? startDpoCheckout({req, orgId:a.orgId, slug:a.orgSlug, planId:invoice.plan_id, email:a.email, name:a.name, invoice, sub})
      : startPaynowCheckout({req, orgId:a.orgId, slug:a.orgSlug, planId:invoice.plan_id, email:a.email, invoice, sub, reuse: earlier.reusable.has(invoice.id)}));
    return NextResponse.json({ ok: true, ...result });
  } catch (e) { return billingFailure(e); }
}
