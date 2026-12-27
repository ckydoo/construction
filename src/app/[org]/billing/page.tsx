'use client';
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiSend, orgApi, PAGE_META } from '@/lib/client';
import { userMessage } from '@/lib/user-message';
import { normaliseCurrencyConfig, toBase, hasRate, type CurrencyConfig } from '@/lib/currency';
import { Badge, Button, Card, CardHead, EmptyState, Icon, Skeleton } from '@/components/ui';
import { useToast } from '@/components/Providers';
import { invoiceIsPayable } from '@/lib/billing-checkout-safety';

const STATUS_LABELS: Record<string, string> = {
  trial_required: 'Trial not started', trialing: '7-day free trial', active: 'Active',
  past_due: 'Payment overdue', grace: 'Payment overdue', switch_pending: 'Payment update pending',
  locked: 'Access paused', cancelled: 'Cancelled', comped: 'No payment due',
};
const STATUS_TONES: Record<string, any> = {
  trial_required: 'amber', trialing: 'blue', active: 'green', past_due: 'amber',
  grace: 'amber', switch_pending: 'violet', locked: 'red', cancelled: 'slate', comped: 'green',
};
const PLAN_ORDER = ['STARTER', 'PRO', 'ENTERPRISE'];
const shortDate = (value: string | null | undefined) => value
  ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  : null;

function zwgEquivalent(priceUsd: number, cfg: CurrencyConfig | null): string | null {
  if (!cfg || !hasRate('ZWG', cfg) || !cfg.enabled?.includes('ZWG')) return null;
  const inBase = toBase(priceUsd, 'USD', cfg);
  const zwg = cfg.base === 'ZWG' ? inBase : inBase * Number(cfg.rates.ZWG || 0);
  return Number.isFinite(zwg) && zwg > 0 ? `≈ ZWG ${zwg.toLocaleString(undefined, { maximumFractionDigits: 2 })} equivalent` : null;
}

/** USD 6, but USD 16.20. */
const money = (n: any) => Number.isInteger(Number(n)) ? String(Number(n)) : Number(n).toFixed(2);

/** Automatic card payments, in every country. */
function CardPayments({ card, plan, price: amount, term, busy, agreed, setAgreed, send, cancel }: any) {
  const price = `USD ${amount}`;
  if (!card.mandate && !card.terms?.includes(term.id)) return <p className="p-4 text-xs muted">{term.label} card payment is not available right now. Choose another billing period to pay by card.</p>;
  if (!card.mandate) return <div className="space-y-3 p-4">
    <Badge tone="blue">Card, renews automatically</Badge>
    <p className="text-xs muted">{card.firstChargeAt
      ? `Add your card now and pay nothing today. The first ${price} is charged around ${shortDate(card.firstChargeAt)}, when the time you already have ends.`
      : `${price} is charged today, then every ${term.per}.`} Tax may be added at checkout, depending on your country.</p>
    <label className="flex items-start gap-2 text-xs">
      <input type="checkbox" className="mt-0.5" checked={agreed} onChange={e => setAgreed(e.target.checked)}/>
      <span>I agree that my card is charged {price} plus any tax every {term.per} until I cancel. I can cancel here at any time. <a href="/legal/refunds" target="_blank" rel="noopener noreferrer" className="underline">Refunds and cancellation</a></span>
    </label>
    <Button variant="primary" icon="CreditCard" disabled={!agreed} loading={busy === 'card-start'}
      onClick={() => send('billing/card', { action: 'subscribe', agreeRecurring: true, planId: plan?.id, term: term.id }, 'card-start')}>Subscribe to {plan?.name} by card</Button>
  </div>;
  const next = shortDate(card.nextChargeAt);
  return <div className="space-y-3 p-4">
    <Badge tone={card.needsCard ? 'red' : card.cancelAtPeriodEnd ? 'slate' : 'green'}>{card.needsCard ? 'Card payment failed' : card.cancelAtPeriodEnd ? 'Cancellation scheduled' : 'Card payments on'}</Badge>
    <p className="text-xs muted">{card.needsCard ? 'Your last card payment did not go through. Update your card to pay what is due.'
      : card.cancelAtPeriodEnd ? `Your card will not be charged again. You keep access until ${next || 'the end of the paid period'}.`
      : `Your card is charged automatically.${next ? ` The next charge is on ${next}.` : ''}`}</p>
    <div className="flex flex-wrap gap-2">
      <Button variant={card.needsCard ? 'primary' : 'ghost'} icon="CreditCard" loading={busy === 'card-update'}
        onClick={() => send('billing/card', { action: 'updateCard' }, 'card-update')}>Update card</Button>
      {card.cancelAtPeriodEnd
        ? <Button variant="ghost" loading={busy === 'keep'} onClick={() => send('billing', { action: 'keepSubscription' }, 'keep')}>Keep subscription</Button>
        : <Button variant="ghost" icon="X" loading={busy === 'cancel'} onClick={cancel}>Cancel subscription</Button>}
    </div>
  </div>;
}

export default function BillingPage() {
  const { org } = useParams<{ org: string }>();
  const qc = useQueryClient();
  const toast = useToast();
  const [selected, setSelected] = useState<string>('STARTER');
  const [termId, setTermId] = useState<string>('MONTHLY');
  const [busy, setBusy] = useState('');
  const [agreed, setAgreed] = useState(false);
  const { data, isLoading }: any = useQuery({
    queryKey: ['billing', org], queryFn: () => apiGet(orgApi(org, 'billing')),
  });
  const { data: meta }: any = useQuery({
    queryKey: ['meta', org], queryFn: () => apiGet(orgApi(org, PAGE_META)),
  });
  const currency = useMemo(() => meta?.org?.currency
    ? normaliseCurrencyConfig(meta.org.currency, meta.org.baseCurrency || 'USD') : null, [meta]);
  const billing = data?.billing;
  const card = data?.card;
  const sub = data?.subscription;
  const invoices: any[] = data?.invoices || [];
  const canManage = billing?.canManage;
  const active = billing?.enabled;
  const status = billing?.status || 'trial_required';
  const dpoInvoice = (i: any) => Boolean(i?.metadata?.dpo)
    || i?.gateway === 'dpo' || i?.gateway === 'mock';
  const prepayInvoice = invoices.find((i: any) => i.status === 'pending' && i.metadata?.prepayAfterTrial === true);
  const firstPayable = card?.mandate ? undefined : prepayInvoice || invoices.find((i: any) => invoiceIsPayable(i, invoices));
  // Cards work everywhere. Paynow is offered beside them in Zimbabwe only.
  const useCard = Boolean(card?.available && !card.mandate && !['comped', 'trial_required'].includes(status));
  const usePaynow = !card?.mandate && card?.paynow !== false;
  const paynowRestart = usePaynow && !firstPayable && (status === 'cancelled' || (billing?.gateway === 'dodo' && ['active', 'trialing'].includes(status)));
  // Until something is paid, any package can be picked and paid for.
  const choosing = Boolean(billing?.canChoosePlan && active && (useCard || usePaynow));
  const payPlanId = choosing ? selected : billing?.plan;
  // The billing period can be picked for any full payment, renewals included.
  const terms: any[] = billing?.terms || [];
  const currentTerm = billing?.term || 'MONTHLY';
  const adjustment = firstPayable?.metadata?.invoiceKind === 'plan_adjustment';
  const pickTerm = terms.length > 1 && active && !['comped', 'trial_required'].includes(status);
  const payingTerm = pickTerm && !adjustment && (useCard || paynowRestart || Boolean(usePaynow && firstPayable));
  const term = terms.find(t => t.id === (pickTerm ? termId : currentTerm)) || terms[0] || { id: 'MONTHLY', label: 'Monthly', per: 'month', months: 1, prices: {} };
  const priceOf = (planId?: string) => money(term.prices[planId || ''] ?? 0);
  const cardPlan = card?.mandate && sub?.pending_plan_id ? {
    toPlan: sub.pending_plan_id, effectiveAt: sub.pending_plan_effective_at, direction: 'downgrade', status: 'pending',
  } : null;
  const pendingChange = cardPlan || billing?.pendingPlanChange;

  useEffect(() => { if (billing?.plan) setSelected(billing.plan); }, [billing?.plan]);
  useEffect(() => { if (billing?.term) setTermId(billing.term); }, [billing?.term]);

  // Back from the card page: ask for the latest state instead of waiting for it.
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    if (query.get('paynow') === 'return') {
      window.history.replaceState(null, '', window.location.pathname);
      toast.push({ tone: 'info', title: 'Checking your Paynow payment', description: 'This can take a few minutes. This page updates when it is confirmed.' });
      const check = () => apiSend(orgApi(org, 'billing/pay'), 'POST', { check: true }).catch(() => undefined).then(() => Promise.all([
        qc.invalidateQueries({ queryKey: ['billing', org] }), qc.invalidateQueries({ queryKey: ['meta', org] }),
      ]));
      check();
      [15_000, 60_000, 180_000].forEach(delay => window.setTimeout(check, delay));
      return;
    }
    if (!query.has('card')) return;
    const returned = query.get('card') === 'return';
    const subscriptionId = query.get('subscription_id');
    window.history.replaceState(null, '', window.location.pathname);
    if (!returned) return;
    toast.push({ tone: 'info', title: 'Checking your card payment', description: 'This can take a few minutes. This page updates when it is confirmed.' });
    const refresh = () => apiSend(orgApi(org, 'billing/card'), 'POST', { action: 'refresh', subscriptionId })
      .catch(() => undefined).then(() => Promise.all([
        qc.invalidateQueries({ queryKey: ['billing', org] }), qc.invalidateQueries({ queryKey: ['meta', org] }),
      ]));
    refresh();
    [15_000, 60_000, 180_000].forEach(delay => window.setTimeout(refresh, delay));
  // Runs once, on arrival.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function send(path: string, body: any, key: string) {
    setBusy(key);
    try {
      const result = await apiSend(orgApi(org, path), 'POST', body);
      if (result.url) { window.location.assign(result.url); return; }
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['billing', org] }),
        qc.invalidateQueries({ queryKey: ['meta', org] }),
      ]);
      const description = result.message
        ? userMessage(result.message, 'Your subscription details have been updated.')
        : 'Your subscription details have been updated.';
      toast.push({ tone: 'success', title: 'Billing updated', description });
      return result;
    } catch (e: any) {
      toast.push({ tone: 'error', title: 'Could not complete billing action', description: userMessage(e, 'We couldn’t update your billing details. Please try again.') });
    } finally { setBusy(''); }
  }
  async function selectPlan(planId: string) {
    setSelected(planId);
    if (status === 'trial_required' && active) {
      setBusy(`plan-${planId}`);
      try {
        await apiSend(orgApi(org, 'billing'), 'POST', { action: 'selectPlan', planId });
        await qc.invalidateQueries({ queryKey: ['billing', org] });
      } catch (e: any) { toast.push({ tone: 'error', title: 'Could not select plan', description: userMessage(e, 'We couldn’t select that plan. Please try again.') }); }
      finally { setBusy(''); }
    }
  }
  async function startTrial(planId: string) { await send('billing', { action: 'startTrial', planId }, 'trial'); }
  async function changePlan(planId: string) {
    await send('billing', { action: 'changePlan', planId }, `change-${planId}`);
  }
  async function cancelPlanChange() {
    await send('billing', { action: 'cancelPlanChange' }, 'cancel-change');
  }
  // Two payment pages can be open at once, and each can still be paid.
  async function pay(body: any, key: string) {
    const openPaynow = invoices.find((i: any) => i.gateway === 'paynow' && i.hosted_url && i.status === 'pending');
    if (body.planId && openPaynow && (openPaynow.plan_id !== body.planId || (body.term && (openPaynow.metadata?.term || 'MONTHLY') !== body.term)) && !window.confirm('You already opened a Paynow payment for another package or billing period. If you paid there, press Cancel and wait for it to appear here, or you may pay twice. Continue with this one?')) return;
    if (card?.checkoutOpen && !window.confirm('You also opened the card payment page. If you finished it there, press Cancel and wait for it to appear here, or you may pay twice. Continue with Paynow?')) return;
    await send('billing/pay', body, key);
  }
  async function payNow() {
    const planId = { ...(choosing ? { planId: payPlanId } : {}), ...(payingTerm ? { term: term.id } : {}) };
    await pay(firstPayable ? { invoiceId: firstPayable.id, ...planId } : { start: true, ...planId }, 'pay-now');
  }
  function choosePlan(planId: string) {
    if (planId !== selected) setAgreed(false); // The agreement names a price.
    setSelected(planId);
    const panel = document.getElementById('payment-options');
    panel?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    panel?.focus({ preventScroll: true });
  }
  function chooseTerm(id: string) {
    if (id !== term.id) setAgreed(false); // The agreement names a price.
    setTermId(id);
  }
  async function switchTerm() {
    if (!window.confirm(`Switch to ${term.label.toLowerCase()} billing? Nothing is charged today. From your next billing date, your card is charged USD ${priceOf(billing?.plan)} every ${term.per}, plus any tax.`)) return;
    await send('billing', { action: 'changeTerm', term: term.id }, 'change-term');
  }
  async function cardAction(path: string, body: any, key: string) {
    const paynowOpen = invoices.some((i: any) => i.gateway === 'paynow' && i.hosted_url && invoiceIsPayable(i, invoices));
    if (body.action === 'subscribe' && paynowOpen && !window.confirm('You also opened a Paynow payment. If you paid there, press Cancel and wait for it to appear here, or you may pay twice. Continue with your card?')) return;
    await send(path, body, key);
  }
  async function cancel() {
    if (!window.confirm(card?.mandate ? 'Stop future card charges? You keep access until the end of the time already covered, and your data stays intact.' : 'Cancel at the end of the current paid period? Your data will stay intact.')) return;
    await send('billing', { action: 'cancel' }, 'cancel');
  }

  async function cardUpgrade(planId: string, name: string, price: string) {
    const upgrade = PLAN_ORDER.indexOf(planId) > PLAN_ORDER.indexOf(billing?.plan);
    if (!window.confirm(upgrade
      ? `Upgrade to ${name}? Your card is charged now for the price difference until your next billing date, then USD ${price} every ${term.per} plus any tax.`
      : `Move to ${name} at your next billing date? Your card is then charged USD ${price} every ${term.per} plus any tax.`)) return;
    await changePlan(planId);
  }

  if (isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-1/3"/><Skeleton className="h-72"/></div>;
  if (!canManage) return <Card><EmptyState icon="ShieldCheck" title="Billing is restricted" description="Only organisation owners and administrators can view or change subscription details."/></Card>;

  const planCards = (billing?.plans || []);
  const payPlan = planCards.find((p: any) => p.id === payPlanId);
  const trialDate = shortDate(billing?.trialEndsAt);
  const periodDate = shortDate(billing?.currentPeriodEnd);
  const changeDate = shortDate(pendingChange?.effectiveAt);

  return <div className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="own-title heading">Billing & subscription</h1><p className="caption mt-1">USD 6 / 14 / 26 per organisation per month, everywhere.{terms.length > 1 ? ' Pay quarterly or annually to save.' : ''} Final charges are shown at checkout.</p></div>
      <Badge tone={STATUS_TONES[status] || 'slate'}>{STATUS_LABELS[status] || status}</Badge>
    </div>

    {!active && <Card><div className="flex items-start gap-3 p-4"><Icon name="ShieldCheck" size={19}/><div><p className="text-sm font-semibold">Billing is not active yet</p><p className="mt-1 text-xs muted">You can keep using this workspace. No payment is needed right now.</p></div></div></Card>}
    {active && billing?.needsPayment && <Card><div className="flex flex-wrap items-center justify-between gap-3 p-4"><div><p className="text-sm font-semibold">Payment needed to keep editing</p><p className="mt-1 text-xs muted">{status === 'locked' ? 'Your data is safe. ' + (card?.mandate ? 'Update your card below to unlock your workspace.' : useCard ? `Subscribe by card${usePaynow ? ' or pay with Paynow' : ''} below to unlock your workspace.` : 'Pay your invoice to unlock your workspace; your paid time starts when you pay.') : 'Your data is safe. Choose a plan to start your free trial, or pay an open invoice.'}</p></div><div className="flex flex-wrap items-center gap-2">{status === 'locked' && usePaynow && !useCard && firstPayable && <Button variant="primary" icon="CreditCard" loading={busy === 'pay-now'} onClick={payNow}>Pay now</Button>}<Badge tone="red">Editing paused</Badge></div></div></Card>}
    {active && billing?.readOnly && <Card><div className="flex flex-wrap items-center justify-between gap-3 p-4"><div><p className="text-sm font-semibold">Editing is paused while payment is overdue{billing?.graceUntil ? ` until ${shortDate(billing.graceUntil)}` : ''}</p><p className="mt-1 text-xs muted">{card?.mandate ? 'Update your card below' : useCard ? `Subscribe by card${usePaynow ? ' or pay with Paynow' : ''} below` : 'Pay the open invoice'} to restore full access. Your data is safe.</p></div><Badge tone="amber">Payment overdue</Badge></div></Card>}
    {active && status === 'trialing' && <Card><div className="flex flex-wrap items-center justify-between gap-3 p-4"><div><p className="text-sm font-semibold">Your 7-day free trial is active</p><p className="mt-1 text-xs muted">Your workspace is ready until {trialDate || 'the trial ends'}. {card?.mandate ? 'Your card is charged automatically after that.' : <>{useCard ? `Add a card${usePaynow ? ' or pay with Paynow' : ''} below` : 'Pay now'} whenever you are ready — your paid time starts {trialDate || 'when the trial ends'}, so the full trial is unchanged.</>}{billing?.plan === 'STARTER' && ' Your trial includes Wages and Buying. On Starter, both are hidden when the trial ends, your records are kept, and Pro brings them back.'}</p></div><div className="flex flex-wrap gap-2"><Button variant="ghost" onClick={() => window.location.assign(`/${encodeURIComponent(org)}/dashboard`)}>Continue to workspace</Button>{usePaynow && !useCard && firstPayable && <Button variant="primary" icon="CreditCard" loading={busy === 'pay-now'} onClick={payNow}>Pay now</Button>}{!card?.mandate && <Badge tone="blue">No card required</Badge>}</div></div></Card>}
    {status === 'comped' && <Card><div className="flex flex-wrap items-center justify-between gap-3 p-4"><div><p className="text-sm font-semibold">No payment required</p><p className="mt-1 text-xs muted">Your workspace is active, and no payment is due.</p></div><Badge tone="green">No payment required</Badge></div></Card>}
    {card?.pendingTerm && <Card><div className="flex flex-wrap items-center justify-between gap-3 p-4"><div><p className="text-sm font-semibold">{terms.find(t => t.id === card.pendingTerm)?.label || 'New'} billing scheduled</p><p className="mt-1 text-xs muted">It starts on {shortDate(card.pendingTermAt) || 'your next billing date'}. Nothing changes until then.</p></div><Button variant="ghost" loading={busy === 'cancel-change'} onClick={cancelPlanChange}>Cancel change</Button></div></Card>}
    {pendingChange && <Card><div className="flex flex-wrap items-center justify-between gap-3 p-4"><div><p className="text-sm font-semibold">{pendingChange.direction === 'upgrade' ? 'Upgrade confirmed' : `${planCards.find((p: any) => p.id === pendingChange.toPlan)?.name || 'New'} plan scheduled`}</p><p className="mt-1 text-xs muted">{pendingChange.status === 'payment_pending'
      ? `Pay the USD ${Number(pendingChange.prorationUsd).toFixed(2)} plan adjustment shown in Invoices to finish the upgrade.`
      : `Your current plan stays active until ${changeDate || 'the end of the period'}. Your next invoice uses the new price.`}</p></div><div className="flex flex-wrap gap-2"><Badge tone="violet">{pendingChange.direction === 'upgrade' ? 'Upgrade' : 'Scheduled change'}</Badge><Button variant="ghost" loading={busy === 'cancel-change'} onClick={cancelPlanChange}>Cancel change</Button></div></div></Card>}

    {pickTerm && <div role="group" aria-label="Billing period" className="flex flex-wrap items-center gap-2">
      {terms.map(t => { const saving = Math.round((1 - t.prices.STARTER / (terms[0].prices.STARTER * t.months)) * 100);
        return <Button key={t.id} variant={t.id === term.id ? 'primary' : 'outline'} aria-pressed={t.id === term.id} onClick={() => chooseTerm(t.id)}>{t.label}{saving > 0 ? ` (save ${saving}%)` : ''}</Button>; })}
      {card?.canChangePlan && !card.pendingTerm && !pendingChange && term.id !== currentTerm && card.terms?.includes(term.id) && <Button variant="ghost" loading={busy === 'change-term'} onClick={switchTerm}>Switch to {term.label.toLowerCase()} billing</Button>}
    </div>}
    <p className="text-xs muted">{choosing ? 'Pick the package you want to pay for. Your package changes once the payment is confirmed.' : 'Once your subscription is active, you can upgrade at any time. Downgrades start at the end of the paid period.'}</p>
    <div className="grid gap-4 lg:grid-cols-3">
      {planCards.map((p: any) => {
        const current = p.id === billing?.plan;
        const amount = Number(term.prices[p.id] ?? p.priceUsd);
        const equivalent = zwgEquivalent(amount, currency);
        const direction = PLAN_ORDER.indexOf(p.id) > PLAN_ORDER.indexOf(billing?.plan) ? 'Upgrade' : 'Downgrade';
        const canChange = (card?.mandate ? card.canChangePlan : billing?.canChangePlan && billing?.gateway !== 'dodo') && !pendingChange && !card?.pendingTerm && term.id === currentTerm && p.id !== billing?.plan;
        return <Card key={p.id} className={current ? 'ring-2 ring-brand-500' : ''}>
          <div className="p-4">
            <div className="flex items-center justify-between"><h2 className="text-base font-semibold">{p.name}</h2>{current && <Badge tone="blue">Current</Badge>}{pendingChange?.toPlan === p.id && !current && <Badge tone="violet">Scheduled</Badge>}</div>
            <p className="mt-2 text-3xl font-bold">USD {money(amount)}<span className="text-xs font-normal muted"> /org/{term.per}</span></p>
            {term.months > 1 && <p className="mt-1 text-xs muted">USD {(amount / term.months).toFixed(2)} a month. Saves USD {money(p.priceUsd * term.months - amount)}.</p>}
            {equivalent && <p className="mt-1 text-xs muted">{equivalent}</p>}
            <p className="mt-2 text-xs muted">{p.maxUsers ? `Up to ${p.maxUsers} users` : 'Unlimited users'} · {p.maxProjects ? `Up to ${p.maxProjects} active projects` : 'Unlimited active projects'}</p>
            <ul className="mt-4 space-y-2 text-xs">
              {p.features.map((f: string) => <li key={f} className="flex gap-2"><Icon name="Check" size={14} className="text-emerald-500"/><span>{f}</span></li>)}
            </ul>
            <div className="mt-5 space-y-2">
              {status === 'trial_required' && <>
                <Button variant={selected === p.id ? 'primary' : 'ghost'} className="w-full" loading={busy === `plan-${p.id}`} onClick={() => selectPlan(p.id)}>{selected === p.id ? 'Selected' : 'Select plan'}</Button>
                {selected === p.id && <Button variant="primary" className="w-full" icon="Rocket" loading={busy === 'trial'} disabled={!active || p.id !== selected} onClick={() => startTrial(p.id)}>Start 7-day free trial</Button>}
              </>}
              {choosing && <Button variant={selected === p.id ? 'primary' : 'outline'} className="w-full" icon="CreditCard" onClick={() => choosePlan(p.id)}>Pay for {p.name}</Button>}
              {canChange && <Button variant={direction === 'Upgrade' ? 'primary' : 'ghost'} className="w-full" loading={busy === `change-${p.id}`} onClick={() => card?.mandate ? cardUpgrade(p.id, p.name, money(amount)) : changePlan(p.id)}>{direction} to {p.name}</Button>}
              {p.contactSales && <Button variant="ghost" className="w-full" loading={busy === 'sales'} disabled={!active || status === 'trial_required'} onClick={() => send('billing', { action: 'contactSales' }, 'sales')}>Contact sales</Button>}
              {status !== 'trial_required' && current && <div className="rounded-md bg-slate-50 px-3 py-2 text-center text-xs muted dark:bg-ink-950/40">{periodDate ? `Current period ends ${periodDate}` : `Trial ends ${trialDate || 'in 7 days'}`}</div>}
            </div>
          </div>
        </Card>;
      })}
    </div>

    <div className="grid gap-4 lg:grid-cols-2">
      <div id="payment-options" tabIndex={-1} className="min-w-0 scroll-mt-20 outline-none"><Card><CardHead title="Payment options" subtitle={choosing || payingTerm ? `${payPlan?.name} package, USD ${priceOf(payPlanId)} every ${term.per}` : 'Secure payments'}/>
        {card?.mandate || useCard ? <CardPayments card={card} plan={payPlan} price={priceOf(payPlanId)} term={term} busy={busy}
          agreed={agreed} setAgreed={setAgreed} send={cardAction} cancel={cancel}/> : null}
        {card?.mandate && card.paynow && <p className="px-4 pb-4 text-xs muted">To pay with Paynow instead, cancel the card subscription. You can start paying with Paynow here when the time already covered ends.</p>}
        {usePaynow && <div className={`space-y-3 p-4 ${useCard ? 'border-t divider' : ''}`}>
          <div className="flex flex-wrap gap-2"><Badge tone="blue">Paynow</Badge>{billing?.dpoFallbackAvailable && <Badge tone="green">Alternative payment option available</Badge>}</div>
          <p className="text-xs muted">Your invoice can be paid securely online, including during the free trial. If the usual option is unavailable, another secure payment option will be offered when available.</p>
          {(paynowRestart || ((useCard || choosing || payingTerm) && firstPayable)) && <Button variant="outline" icon="CreditCard" loading={busy === 'pay-now'}
            onClick={payNow}>{dpoInvoice(firstPayable) ? 'Pay with DPO Pay' : 'Pay with Paynow'}{choosing ? ` (USD ${priceOf(payPlanId)})` : adjustment ? ` (USD ${money(firstPayable.amount_usd)})` : payingTerm ? ` (USD ${priceOf(payPlanId)})` : ''}</Button>}
          {['active','trialing','grace','past_due','switch_pending'].includes(status) && !sub?.cancelled_at && <Button variant="ghost" icon="X" loading={busy === 'cancel'} onClick={cancel}>Cancel at period end</Button>}
        </div>}</Card></div>
      <div id="invoices" className="min-w-0"><Card><CardHead title="Invoices" subtitle="Your billing history"/>
        <div className="p-4">
          {invoices.length === 0 ? <EmptyState icon="Receipt" title="No invoices yet" description="Invoices appear here when your subscription starts or renews."/> :
            <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr className="border-b divider muted"><th className="py-2">Invoice</th><th className="py-2">Period</th><th className="py-2">Amount</th><th className="py-2">Status</th><th className="py-2"></th></tr></thead><tbody>
              {invoices.map((i: any) => <tr key={i.id} className="border-b divider/60"><td className="py-2 font-mono text-xs">{i.invoice_number}{i.metadata?.invoiceKind === 'plan_adjustment' && <span className="mt-0.5 block font-sans text-xs muted">Plan adjustment</span>}</td><td className="py-2">{new Date(i.period_start).toLocaleDateString('en-GB')}</td><td className="py-2">USD {Number(i.amount_usd).toFixed(2)}</td><td className="py-2"><Badge tone={i.status === 'paid' ? 'green' : i.status === 'failed' ? 'red' : 'amber'}>{i.status}</Badge></td><td className="py-2 text-right">{status !== 'comped' && !card?.mandate && (usePaynow || i.metadata?.invoiceKind === 'plan_adjustment') && invoiceIsPayable(i, invoices) && <Button size="sm" variant="primary" loading={busy === `pay-${i.id}`} onClick={() => pay({ invoiceId: i.id }, `pay-${i.id}`)}>{dpoInvoice(i) ? 'Pay with DPO Pay' : 'Pay with Paynow'}</Button>}</td></tr>)}
            </tbody></table></div>}
          <p className="mt-3 text-xs muted">Final charges are shown at checkout. Your data stays safe if a payment is missed.</p>
        </div></Card></div>
    </div>
  </div>;
}
