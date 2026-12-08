import { NextResponse } from 'next/server';
import { billingAdmin } from '@/lib/billing-api';
import { dodoSandboxConfig } from '@/lib/dodo-sandbox-config';
import { dodoTestCheckoutStore } from '@/lib/dodo-test-checkout-store';
import { dodoTestEventStore } from '@/lib/dodo-test-event-store';
import { startDodoTestCheckout } from '@/lib/dodo-test-checkout';
import { createDodoTestClient } from '@/lib/dodo-test-client';
import { isPlanId } from '@/lib/billing-plans';
import { supabaseAdmin } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ org: string }> };

async function context(ctx: Ctx) {
  const cfg = dodoSandboxConfig();
  if (!cfg.ready) return { error: NextResponse.json({ error:'Dodo sandbox is not configured.' }, { status:404 }) };
  const { org } = await ctx.params;
  const auth = await billingAdmin(org);
  if (auth.error) return { error:auth.error };
  if (auth.a.orgId !== cfg.orgId) return { error:NextResponse.json({ error:'Dodo sandbox is not available for this workspace.' }, { status:404 }) };
  return { cfg, a:auth.a };
}

export async function GET(_req: Request, ctx: Ctx) {
  const c = await context(ctx); if (c.error || !c.cfg || !c.a) return c.error;
  try {
    const { data, error } = await supabaseAdmin().from('dodo_checkout_attempts')
      .select('id,plan_id,state,subscription_id,provider_status,cancel_at_period_end,next_billing_at,created_at')
      .eq('organization_id',c.a.orgId).eq('environment','test').order('created_at',{ascending:false}).limit(1).maybeSingle();
    if (error) throw Error('sandbox query');
    let payments: unknown[] = [];
    if (data) {
      const r = await supabaseAdmin().from('dodo_test_payments').select('payment_id,total_minor,tax_minor,period_start,period_end,created_at').eq('attempt_id',data.id).order('created_at',{ascending:false}).limit(20);
      if (r.error) throw Error('sandbox payments');
      payments = r.data || [];
    }
    return NextResponse.json({ attempt:data, payments }, { headers:{'Cache-Control':'no-store'} });
  } catch { return NextResponse.json({error:'Could not load Dodo sandbox.'},{status:503}); }
}

export async function POST(req: Request, ctx: Ctx) {
  const c = await context(ctx); if (c.error || !c.cfg || !c.a) return c.error;
  if (req.headers.get('origin') !== c.cfg.origin || !(req.headers.get('content-type') || '').toLowerCase().startsWith('application/json'))
    return NextResponse.json({error:'Invalid request origin.'},{status:403});
  try {
    const b = await req.json();
    const client = createDodoTestClient(c.cfg.apiKey);
    if (b.action === 'checkout') {
      const planId: unknown = b.planId;
      if (!isPlanId(planId) || b.confirmTest !== true) return NextResponse.json({error:'Select a plan and confirm this is a test.'},{status:400});
      const result = await startDodoTestCheckout({ organizationId:c.a.orgId, planId, productId:c.cfg.products[planId],
        email:c.a.email, name:c.a.name || c.a.email, returnUrl:`${c.cfg.origin}/${encodeURIComponent(c.a.orgSlug)}/billing/dodo-test`,
        provider:client, store:dodoTestCheckoutStore() });
      return NextResponse.json({url:result.checkoutUrl});
    }
    if (b.action === 'cancel' || b.action === 'close') {
      const { data, error } = await supabaseAdmin().from('dodo_checkout_attempts').select('id,subscription_id,product_id')
        .eq('organization_id',c.a.orgId).eq('environment','test').in('state',['session_open','active']).maybeSingle();
      if (error || !data?.subscription_id) return NextResponse.json({error:'No test subscription is available to cancel.'},{status:409});
      let s = await client.subscription(data.subscription_id);
      if (s?.subscription_id !== data.subscription_id || s?.metadata?.myla_attempt_id !== data.id || s?.product_id !== data.product_id)
        return NextResponse.json({error:'Test subscription identity could not be verified.'},{status:409});
      if (b.action === 'close') {
        if (!['cancelled','expired','failed'].includes(s.status)) return NextResponse.json({error:'Dodo has not confirmed that the test subscription has ended.'},{status:409});
        const closed = await supabaseAdmin().from('dodo_checkout_attempts')
          .update({state:'closed',provider_status:s.status,updated_at:new Date().toISOString()})
          .eq('id',data.id).eq('organization_id',c.a.orgId).eq('environment','test').eq('subscription_id',data.subscription_id)
          .in('state',['session_open','active']).select('id').maybeSingle();
        if (closed.error || !closed.data) throw Error('Could not close test attempt');
        return NextResponse.json({ok:true,message:'Ended test subscription archived. You can start another test.'});
      }
      if (!s.cancel_at_next_billing_date && !['cancelled','expired'].includes(s.status)) {
        await client.cancelAtPeriodEnd(data.subscription_id);
        s = await client.subscription(data.subscription_id);
      }
      if (s?.subscription_id !== data.subscription_id || s?.metadata?.myla_attempt_id !== data.id || s?.product_id !== data.product_id ||
          (s.cancel_at_next_billing_date !== true && !['cancelled','expired'].includes(s.status))) throw Error('Cancellation unconfirmed');
      const next = s.next_billing_date ? new Date(s.next_billing_date).toISOString() : null;
      await dodoTestEventStore(c.a.orgId).observeSubscription({attemptId:data.id,subscriptionId:data.subscription_id,status:s.status,cancelAtPeriodEnd:s.cancel_at_next_billing_date === true,nextBillingAt:next});
      return NextResponse.json({ok:true,message:'Test cancellation confirmed by Dodo.'});
    }
    return NextResponse.json({error:'Unknown sandbox action.'},{status:400});
  } catch { return NextResponse.json({error:'The test request could not be completed or its outcome is unknown. Check the test subscription before retrying.'},{status:503}); }
}
