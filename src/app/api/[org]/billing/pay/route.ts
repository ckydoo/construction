import { NextResponse } from 'next/server';
import { billingAdmin, billingFailure, billingMutationError } from '@/lib/billing-api';
import { getInvoices, getSubscription } from '@/lib/billing';
import { reopenInvoiceForCheckout } from '@/lib/billing-lifecycle';
import { startDpoCheckout } from '@/lib/dpo-billing';
import { startPaynowCheckout } from '@/lib/paynow-billing';
import { runGuardedBillingCheckout } from '@/lib/billing-checkout-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ org: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { org } = await params;
  const { a, error } = await billingAdmin(org); if (error) return error;
  const blocked = billingMutationError(); if (blocked) return blocked;
  try {
    const b = await req.json();
    const invoiceId = String(b.invoiceId || '');
    const invoices = await getInvoices(a.orgId, 100);
    const found = invoices.find(i => i.id === invoiceId);
    if (!found) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 });
    if (!['dpo','mock','paynow'].includes(found.gateway))
      return NextResponse.json({ error: 'This invoice is not a Paynow/DPO invoice.' }, { status: 400 });
    const sub = await getSubscription(a.orgId);
    if (!sub) return NextResponse.json({ error: 'Billing subscription not found.' }, { status: 404 });
    // Overdue and declined invoices stay payable: paying one unlocks the workspace.
    const invoice = await reopenInvoiceForCheckout(found, sub, invoices);
    // Invoice metadata is authoritative: Paynow is primary, while DPO/webhook
    // fallback invoices (including the local mock) retain their own rail.
    const dpoInvoice = Boolean(invoice.metadata?.dpo)
      || invoice.gateway === 'dpo' || invoice.gateway === 'mock';
    const create = () => dpoInvoice
      ? startDpoCheckout({req, orgId:a.orgId, slug:a.orgSlug, planId:invoice.plan_id, email:a.email, name:a.name, invoice, sub})
      : startPaynowCheckout({req, orgId:a.orgId, slug:a.orgSlug, planId:invoice.plan_id, email:a.email, invoice, sub});
    // Disabled by default until historical links/mandates and automatic DPO
    // renewals are covered. Never fall back to an unguarded checkout on error.
    const result = process.env.BILLING_RAIL_GUARD_ENABLED === 'true'
      ? await runGuardedBillingCheckout({organizationId:a.orgId,invoiceId:invoice.id,gateway:invoice.gateway as 'paynow'|'dpo'|'mock',create})
      : await create();
    return NextResponse.json({ ok: true, ...result });
  } catch (e) { return billingFailure(e); }
}
