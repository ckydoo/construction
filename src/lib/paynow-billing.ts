/* Paynow Zimbabwe primary monthly checkout / invoice flow. DPO Pay remains
 * configured as the tokenised recurring fallback; see dpo-billing.ts.
 * No tokenisation or silent autodebit is used: each month the customer pays a
 * customer-present Paynow transaction. Hash verification, exact reference and
 * amount matching, polling confirmation and webhook idempotency are mandatory.
 * Stripe is no longer used. */
import { createHash } from 'node:crypto';
import {
  baseUrl, billingActive, billingConfig, billingError, claimInvoice, getInvoiceByReference, getInvoices, notifyBilling,
  markWebhookProcessed, paynowMockEnabled, recordBillingEvent,
  recordWebhookEvent, safeHashEqual, shortHash, updateInvoice,
  validateInvoiceAmount, type BillingInvoice, type BillingSubscription,
} from './billing';
import { activatePaidInvoice, markInvoiceFailed, PAID_TWICE } from './billing-lifecycle';
import { recordMonitorEvent } from './monitor';
import { PLAN_MAP, TERMS, termOf, type PlanId } from './billing-plans';

type FormPair = [string, string];
type ParsedForm = { pairs: FormPair[]; map: Record<string, string> };

function decodeComponent(value: string): string {
  try { return decodeURIComponent(String(value || '').replace(/\+/g, ' ')); }
  catch { return String(value || '').replace(/\+/g, ' '); }
}
export function parseUrlEncoded(raw: string): ParsedForm {
  const pairs: FormPair[] = [];
  for (const part of String(raw || '').split('&').filter(Boolean)) {
    const at = part.indexOf('=');
    const key = decodeComponent(at < 0 ? part : part.slice(0, at));
    const value = decodeComponent(at < 0 ? '' : part.slice(at + 1));
    pairs.push([key, value]);
  }
  const map: Record<string, string> = {};
  for (const [k, v] of pairs) map[k.toLowerCase()] = v;
  return { pairs, map };
}
export function paynowHash(values: string[], key: string): string {
  return createHash('sha512').update(values.join('') + key, 'utf8').digest('hex').toUpperCase();
}
export function verifyPaynowForm(raw: string, key: string): ParsedForm & { valid: boolean; calculated: string } {
  const parsed = parseUrlEncoded(raw);
  const supplied = String(parsed.map.hash || '').toUpperCase();
  const calculated = paynowHash(parsed.pairs.filter(([k]) => k.toLowerCase() !== 'hash').map(([, v]) => v), key);
  return { ...parsed, valid: safeHashEqual(supplied, calculated), calculated };
}
function formBody(fields: Record<string, string>, key: string): string {
  const values = Object.values(fields);
  const hash = paynowHash(values, key);
  return new URLSearchParams({ ...fields, hash }).toString();
}

/** Hash-verified Paynow initiate request. `tokenize` is intentionally absent. */
export async function startPaynowCheckout(input: {
  req: Request; orgId: string; slug: string; planId: PlanId; email: string;
  invoice: BillingInvoice; sub: BillingSubscription; reuse?: boolean;
}) {
  const cfg = billingConfig();
  if (!billingActive()) billingError('Billing is in shadow mode.', 503);
  if (!cfg.paynowReady) billingError('Paynow integration ID and key are not configured.', 503);
  if (input.invoice.status !== 'pending') billingError('This invoice is no longer awaiting payment.', 409);
  const amount = validateInvoiceAmount(input.invoice, input.planId);
  const origin = baseUrl(input.req);
  const reference = input.invoice.reference;
  const returnUrl = cfg.paynowReturnUrl || `${origin}/${encodeURIComponent(input.slug)}/billing?paynow=return&reference=${encodeURIComponent(reference)}`;
  const resultUrl = cfg.paynowResultUrl || `${origin}/api/webhooks/paynow`;
  const fields: Record<string, string> = {
    id: cfg.paynowId,
    reference,
    amount,
    additionalinfo: input.invoice.metadata?.invoiceKind === 'plan_adjustment'
      ? `MYLA ${PLAN_MAP[input.planId].name} plan adjustment`
      : `MYLA ${PLAN_MAP[input.planId].name} ${TERMS[termOf(input.invoice.metadata)].label.toLowerCase()} subscription`,
    returnurl: returnUrl,
    resulturl: resultUrl,
    status: 'Message',
  };
  if (input.email) fields.authemail = input.email;

  if (paynowMockEnabled()) {
    const paynowReference = `MOCK-${shortHash(reference).toUpperCase()}`;
    const pollUrl = new URL('/api/webhooks/paynow/mock-poll', origin);
    pollUrl.searchParams.set('reference', reference);
    if (cfg.qaSecret) pollUrl.searchParams.set('qa_secret', cfg.qaSecret);
    const hosted = new URL('/api/webhooks/paynow/mock', origin);
    hosted.searchParams.set('reference', reference);
    if (cfg.qaSecret) hosted.searchParams.set('qa_secret', cfg.qaSecret);
    const pollUrlValue = pollUrl.toString();
    const hostedUrl = hosted.toString();
    await updateInvoice(input.invoice.id, {
      hosted_url: hostedUrl, poll_url: pollUrlValue, gateway_reference: paynowReference,
      metadata: { ...(input.invoice.metadata || {}), paynowMock: true },
    });
    return { url: hostedUrl, pollUrl: pollUrlValue, mock: true, reference };
  }

  // A page that can still be paid is shown again instead of opening a second one.
  if (input.reuse && input.invoice.hosted_url && age(input.invoice.metadata?.paynowOpenedAt) < PAGE_REUSE_MS)
    return { url: input.invoice.hosted_url, pollUrl: input.invoice.poll_url, mock: false, reference };
  const preparing = 'Your Paynow page is being prepared. Try again in a minute.';
  if (age(input.invoice.metadata?.paynowOpeningAt) < 60_000) billingError(preparing, 409);
  const { paynowOpeningAt: _old, ...metadata } = input.invoice.metadata || {};
  if (!await claimInvoice(input.invoice, { metadata: { ...metadata, paynowOpeningAt: new Date().toISOString() } }))
    billingError(preparing, 409);
  try {
    return await openPaynowPage(fields, reference, input.invoice.id, metadata);
  } catch (e) {
    await updateInvoice(input.invoice.id, { metadata }).catch(() => {});
    throw e;
  }
}

const PAGE_REUSE_MS = 24 * 3600_000;
const age = (at: unknown) => { const t = Date.parse(String(at || '')); return Number.isFinite(t) ? Date.now() - t : Infinity; };

async function openPaynowPage(fields: Record<string, string>, reference: string, invoiceId: string, metadata: Record<string, any>) {
  const cfg = billingConfig();
  const body = formBody(fields, cfg.paynowKey);
  const res = await fetch(cfg.paynowInitiateUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    cache: 'no-store',
  });
  const text = await res.text();
  const verified = verifyPaynowForm(text, cfg.paynowKey);
  if (!res.ok || !verified.valid || String(verified.map.status || '').toLowerCase() !== 'ok') {
    billingError(`Paynow initiate failed: ${verified.map.error || 'invalid response or hash'}`, 502);
  }
  const browserUrl = verified.map.browserurl;
  if (!browserUrl) billingError('Paynow did not return a checkout URL.', 502);
  await updateInvoice(invoiceId, {
    hosted_url: browserUrl, poll_url: verified.map.pollurl || null,
    gateway_reference: verified.map.paynowreference || null,
    metadata: { ...metadata, paynowInitiateStatus: verified.map.status, paynowOpenedAt: new Date().toISOString() },
  });
  return { url: browserUrl, pollUrl: verified.map.pollurl || null, mock: false, reference };
}

function pollUrlAllowed(raw: string, origin: string): boolean {
  try {
    const u = new URL(raw);
    const localHost = new URL(origin).host;
    // In production Paynow poll URLs are HTTPS. Local QA may use the server's
    // own HTTP origin; never follow an arbitrary host supplied by a webhook.
    if (u.protocol !== 'https:' && u.host !== localHost) return false;
    const cfg = billingConfig();
    const allowed = new Set([
      'www.paynow.co.zw', 'staging.paynow.co.zw',
      new URL(cfg.paynowInitiateUrl).host, localHost,
    ]);
    return allowed.has(u.host);
  } catch { return false; }
}

/** What Paynow itself says about one payment page, or null if it cannot say. */
async function readPaynowStatus(pollUrl: string, reference: string, amount: string, origin: string): Promise<{ status: string; paynowReference: string | null } | null> {
  if (!pollUrlAllowed(pollUrl, origin)) return null;
  const cfg = billingConfig();
  const res = await fetch(pollUrl, { method: 'GET', cache: 'no-store', signal: AbortSignal.timeout(8000) });
  const raw = await res.text();
  const verified = verifyPaynowForm(raw, cfg.paynowEffectiveKey);
  if (!res.ok || !verified.valid) return null;
  if (String(verified.map.reference || '') !== reference || Number(verified.map.amount || '').toFixed(2) !== amount) return null;
  return { status: String(verified.map.status || '').toLowerCase(), paynowReference: verified.map.paynowreference || null };
}
const PAID = ['paid','awaiting delivery','delivered'];
async function pollPaynowStatus(pollUrl: string, reference: string, amount: string, origin: string): Promise<boolean> {
  return PAID.includes((await readPaynowStatus(pollUrl, reference, amount, origin))?.status || '');
}

export type PaynowCheck = { paid: boolean; paying: boolean; unknown: boolean; reusable: Set<string> };

/** Ask Paynow about every page this workspace opened and has not settled. A
 * payment whose notification was late or lost is recorded here. */
export async function checkOpenPaynowPages(orgId: string, origin: string): Promise<PaynowCheck> {
  const found: PaynowCheck = { paid: false, paying: false, unknown: false, reusable: new Set() };
  const cfg = billingConfig();
  if (!cfg.paynowReady) return found;
  for (const invoice of await getInvoices(orgId, 100)) {
    if (invoice.gateway !== 'paynow' || !invoice.poll_url || !['pending', 'failed', 'cancelled'].includes(invoice.status)) continue;
    const opened = age(invoice.metadata?.paynowOpenedAt || (invoice as any).updated_at);
    if (opened > 35 * 24 * 3600_000 || invoice.raw_status === PAID_TWICE) continue;
    let page: Awaited<ReturnType<typeof readPaynowStatus>> = null;
    try { page = await readPaynowStatus(invoice.poll_url, invoice.reference, Number(invoice.amount_usd).toFixed(2), origin); }
    catch (e) { console.error('[paynow-check]', e); }
    if (!page) { if (opened < PAGE_REUSE_MS) found.unknown = true; continue; }
    if (PAID.includes(page.status)) {
      // The notification may have been handled while Paynow was answering.
      const latest = await getInvoiceByReference(invoice.reference);
      if (latest && latest.status !== 'paid')
        await activatePaidInvoice(latest, { gateway: 'paynow', gatewayReference: page.paynowReference, rawStatus: 'Paid' });
      found.paid = true;
    } else if (['cancelled', 'refunded', 'disputed'].includes(page.status)) {
      // Paynow never lets a cancelled page be paid, so a new one is safe.
      await updateInvoice(invoice.id, { hosted_url: null, poll_url: null, gateway_reference: null });
    } else if (page.status === 'sent' && opened < 30 * 60_000) found.paying = true;
    else if (page.status === 'created') found.reusable.add(invoice.id);
  }
  return found;
}

export const PAYMENT_CONFIRMED = 'Your earlier Paynow payment has just been confirmed. Nothing more is due now.';
/** Run before any new payment is started, by card or by Paynow. */
export async function confirmNoPaynowPayment(orgId: string, origin: string): Promise<PaynowCheck> {
  const found = await checkOpenPaynowPages(orgId, origin);
  if (found.paid) return found;
  if (found.paying) billingError('A Paynow payment is still being processed. Wait a few minutes and refresh Billing, so you do not pay twice.', 409);
  if (found.unknown) billingError('We could not check your earlier Paynow payment, so we have not started another one. Try again in a few minutes.', 503);
  return found;
}

export function buildMockPaynowPayload(input: {
  reference: string; amount: string; paynowReference?: string; pollUrl?: string;
  status?: string; key?: string;
}): string {
  const cfg = billingConfig();
  const fields: Record<string, string> = {
    reference: input.reference,
    amount: input.amount,
    paynowreference: input.paynowReference || `MOCK-${shortHash(input.reference).toUpperCase()}`,
    pollurl: input.pollUrl || '',
    status: input.status || 'Paid',
  };
  return formBody(fields, input.key || cfg.paynowEffectiveKey);
}

/** Hash-verified, idempotent Paynow status update. Returns `retry` so the route
 * can answer 5xx and let Paynow's ten-retry mechanism deliver it again. */
export async function processPaynowWebhook(raw: string, req?: Request) {
  const cfg = billingConfig();
  if (!billingActive()) billingError('Billing is disabled.', 503);
  if (!cfg.paynowReady) billingError('Paynow is not configured.', 503);
  const parsed = verifyPaynowForm(raw, cfg.paynowEffectiveKey);
  if (!parsed.valid) billingError('Invalid Paynow hash.', 400);
  const provider = cfg.mode === 'qa' ? 'mock' : 'paynow';
  const eventId = shortHash(raw);
  const inserted = await recordWebhookEvent(provider, eventId, parsed.map.status || 'status_update', parsed.map);
  if (!inserted) return { ok: true, duplicate: true, status: parsed.map.status };

  const reference = String(parsed.map.reference || '');
  const amount = Number(parsed.map.amount || '').toFixed(2);
  const invoice = await getInvoiceByReference(reference);
  if (!invoice) billingError('Unknown Paynow reference.', 400);
  if (Number(invoice.amount_usd).toFixed(2) !== amount) billingError('Paynow amount does not match the invoice.', 400);
  if (invoice.status === 'paid') {
    // Another page for the same invoice was paid as well.
    const second = parsed.map.paynowreference;
    if (second && invoice.gateway_reference && second !== invoice.gateway_reference && PAID.includes(String(parsed.map.status || '').toLowerCase())) {
      await recordBillingEvent(invoice.organization_id, 'double_billing_alert', `${reference}:${second}`, `Paynow payment ${second} paid an invoice that was already paid.`);
      await recordMonitorEvent({ kind: 'error', source: 'billing', message: 'An invoice was paid twice through Paynow; one payment needs a refund',
        detail: { organizationId: invoice.organization_id, reference, paynowReference: second } });
      await notifyBilling(invoice.organization_id, 'We are checking a possible double payment',
        'The same invoice was paid twice. Contact support so the extra payment can be refunded. Your access is not affected.', 'ALERT', '/billing');
    }
    await markWebhookProcessed(provider, eventId);
    return { ok: true, duplicate: true, status: parsed.map.status };
  }
  const status = String(parsed.map.status || '').toLowerCase();
  const failedStatuses = ['cancelled','disputed','refunded'];

  if (PAID.includes(status)) {
    // Polling confirmation is mandatory in live mode; mock mode polls its local
    // signed endpoint. A failed poll means "retry", never "assume paid".
    const pollUrl = parsed.map.pollurl || invoice.poll_url || '';
    const origin = baseUrl(req);
    if (!await pollPaynowStatus(pollUrl, reference, amount, origin)) {
      await recordBillingEvent(invoice.organization_id, 'paynow_poll_failed', eventId, 'Paynow payment not yet confirmed by poll URL.');
      return { ok: false, retry: true, reason: 'poll_confirmation_failed' };
    }
    await activatePaidInvoice(invoice, {
      gateway: provider,
      gatewayReference: parsed.map.paynowreference || invoice.gateway_reference,
      rawStatus: parsed.map.status,
    });
    await markWebhookProcessed(provider, eventId);
    return { ok: true, status: parsed.map.status, invoice: invoice.reference };
  }
  if (failedStatuses.includes(status)) {
    // A late notice about an older page says nothing about the current one.
    if (parsed.map.pollurl && invoice.poll_url && parsed.map.pollurl !== invoice.poll_url) {
      await markWebhookProcessed(provider, eventId);
      return { ok: true, status: parsed.map.status, ignored: true };
    }
    await markInvoiceFailed(invoice, `Paynow status ${parsed.map.status}`, parsed.map.status);
    await markWebhookProcessed(provider, eventId);
    return { ok: true, status: parsed.map.status, failed: true, invoice: invoice.reference };
  }
  await updateInvoice(invoice.id, { raw_status: parsed.map.status || null });
  await markWebhookProcessed(provider, eventId);
  return { ok: true, status: parsed.map.status, invoice: invoice.reference };
}
