import { NextResponse } from 'next/server';
import { billingAdmin, billingFailure, billingMutationError } from '@/lib/billing-api';
import { getInvoices, getOrgCountryText, getSubscription } from '@/lib/billing';
import { invoiceIsPayable } from '@/lib/billing-checkout-safety';
import { confirmNoCardCheckout, paynowAllowed } from '@/lib/dodo-billing';
import { reopenInvoiceForCheckout, startPaynowPeriod } from '@/lib/billing-lifecycle';
import { startDpoCheckout } from '@/lib/dpo-billing';
import { startPaynowCheckout } from '@/lib/paynow-billing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ org: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { org } = await params;
  const { a, error } = await billingAdmin(org); if (error) return error;
  const blocked = billingMutationError(); if (blocked) return blocked;
  try {
    const b = await req.json();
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
    const invoice = await reopenInvoiceForCheckout(found, sub, invoices);
    // Invoice metadata is authoritative: Paynow is primary, while DPO/webhook
    // fallback invoices (including the local mock) retain their own rail.
    const dpoInvoice = Boolean(invoice.metadata?.dpo)
      || invoice.gateway === 'dpo' || invoice.gateway === 'mock';
    const result = await (dpoInvoice
      ? startDpoCheckout({req, orgId:a.orgId, slug:a.orgSlug, planId:invoice.plan_id, email:a.email, name:a.name, invoice, sub})
      : startPaynowCheckout({req, orgId:a.orgId, slug:a.orgSlug, planId:invoice.plan_id, email:a.email, invoice, sub}));
    return NextResponse.json({ ok: true, ...result });
  } catch (e) { return billingFailure(e); }
}
