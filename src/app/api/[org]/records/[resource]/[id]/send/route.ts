import { NextResponse } from 'next/server';
import { apiAuth, type AuthCtx } from '@/lib/auth';
import { getResource } from '@/lib/resources';
import { getRecord, updateRecord } from '@/lib/records';
import { billingGuard, writeGuard, capabilityGuard } from '@/lib/guard';
import { buildScope } from '@/lib/access';
import { supabaseAdmin } from '@/lib/supabase';
import { buildDocumentPdf } from '@/lib/document-pdf';
import { validateWorkflowTransition } from '@/lib/workflow';
import { recordClaimProgress } from '@/lib/claim-progress';
import { isSmtpConfigured, sendDocumentEmail } from '@/lib/email';
import { variationLink } from '@/lib/variation-link';
import { DAILY_DOCUMENT_EMAILS, DOCUMENT_WORDS, EMAILABLE, defaultDocumentEmail, emailState, renderDocumentEmail, validEmail } from '@/lib/document-email';

export const runtime = 'nodejs';
type Ctx = { params: Promise<{ org: string; resource: string; id: string }> };
const fail = (error: string, status: number, more: object = {}) => NextResponse.json({ error, ...more }, { status });
const TEMPLATE = 'client_document';

async function open(ctx: Ctx, write: boolean) {
  const { org, resource, id } = await ctx.params;
  const a = await apiAuth(org); const def = getResource(resource);
  if (!a) return { stop: fail('Unauthorized', 401) };
  if (!def || !EMAILABLE[resource]) return { stop: fail('Only quotations, variations and invoices can be emailed.', 404) };
  const g = billingGuard(a, { write }) || writeGuard(a.config, a.role, resource) || capabilityGuard(a.role, 'exports');
  if (g) return { stop: g };
  const row: any = await getRecord(a.orgId, resource, id, await buildScope(a));
  if (!row) return { stop: fail('Record not found', 404) };
  return { a, def, row, resource, id };
}

async function history(a: AuthCtx, resource: string, id: string) {
  const { data, error } = await supabaseAdmin().from('email_outbox').select('recipient_email,sent_at,payload')
    .eq('template_key', TEMPLATE).eq('status', 'sent')
    .contains('payload', { orgId: a.orgId, resource, recordId: id })
    .order('sent_at', { ascending: false }).limit(10);
  if (error) throw error;
  return (data || []).map(r => ({ to: r.recipient_email, at: r.sent_at, by: (r.payload as any)?.sentBy || '' }));
}

export async function GET(req: Request, ctx: Ctx) {
  const o = await open(ctx, false); if (o.stop) return o.stop;
  const { a, row, resource, id } = o;
  const sent = await history(a, resource, id);
  if (new URL(req.url).searchParams.get('history')) return NextResponse.json({ sent });
  const state = emailState(resource, row.status);
  if (state === 'no') return fail('This document can no longer be sent.', 409);
  const built = await buildDocumentPdf(a, resource, id); if (built.error) return built.error;
  const d = built.document;
  return NextResponse.json({
    ...defaultDocumentEmail({ resource, documentNo: d.documentNo, total: d.total, balance: d.balance, currency: d.currency, row, companyName: d.company.displayName, clientName: d.partyName,
      approvalLink: resource === 'changeOrders' && ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW'].includes(String(row.status)) ? variationLink(a.orgId, row) : undefined }),
    to: validEmail(d.party?.email) || '', clientName: d.party ? d.partyName : '', filename: d.filename, draft: state === 'draft',
    replyTo: validEmail(d.company.email) || validEmail(a.email) || '', copyTo: a.email,
    missingBankDetails: resource === 'arInvoices' && !d.company.bankDetails, available: isSmtpConfigured(), confirmed: a.emailVerified, sent,
  }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: Request, ctx: Ctx) {
  const o = await open(ctx, true); if (o.stop) return o.stop;
  const { a, def, resource, id } = o; let row = o.row;
  const body = await req.json().catch(() => ({}));
  const to = validEmail(body.to);
  const subject = String(body.subject || '').replace(/[\r\n]+/g, ' ').trim();
  const message = String(body.message || '').trim();
  const requestId = String(body.requestId || '');
  if (!to) return fail('Enter one valid email address.', 400);
  if (!subject || subject.length > 200) return fail('Enter a subject of up to 200 characters.', 400);
  if (!message || message.length > 5000) return fail('Enter a message of up to 5,000 characters.', 400);
  if (!/^[\w-]{8,64}$/.test(requestId)) return fail('Refresh the page and try again.', 400);
  if (!a.emailVerified) return fail('Please confirm your own email address before sending to clients.', 403);
  if (!isSmtpConfigured()) return fail('Your workspace cannot send email right now. Download the PDF and send it yourself.', 503);

  const state = emailState(resource, row.status);
  if (state === 'no') return fail('This document can no longer be sent.', 409);
  if (state === 'draft' && body.reviewed !== true) return fail('Please confirm that you have checked the details and amount.', 400);

  const admin = supabaseAdmin();
  const used = await admin.from('email_outbox').select('id', { count: 'exact', head: true })
    .eq('template_key', TEMPLATE).in('status', ['sent', 'cancelled']).contains('payload', { orgId: a.orgId })
    .gte('created_at', new Date(Date.now() - 86_400_000).toISOString());
  if (used.error) throw used.error;
  if ((used.count || 0) >= DAILY_DOCUMENT_EMAILS) return fail(`Your company can email ${DAILY_DOCUMENT_EMAILS} documents a day. Please try again tomorrow.`, 429);

  // Claimed as "cancelled" so the daily email sweep never picks it up, and a double click cannot send twice.
  const claim = await admin.from('email_outbox').insert({
    recipient_email: to, template_key: TEMPLATE, subject, html: '', text_body: '', status: 'cancelled', last_error: 'Not sent yet.',
    dedupe_key: `${TEMPLATE}:${a.orgId}:${id}:${requestId}`,
    payload: { orgId: a.orgId, resource, recordId: id, sentBy: a.name, sentById: a.userId },
  }).select('id').single();
  if (claim.error) {
    if (claim.error.code === '23505') return fail('This email is already being sent. Refresh to see if it went.', 409);
    throw claim.error;
  }
  const release = (error: string) => admin.from('email_outbox').update({ status: 'failed', last_error: error.slice(0, 300) }).eq('id', claim.data.id);

  let statusChanged = false;
  if (state === 'draft') {
    const next = EMAILABLE[resource].sentStatus;
    const step = validateWorkflowTransition(resource, String(row.status || ''), next, a.role);
    if (!step.ok) { await release('Status change refused.'); return fail(step.error, step.status); }
    const patch = resource === 'estimates'
      ? { status: next, submissionReviewed: true, submittedDate: row.submittedDate || new Date().toISOString().slice(0, 10) }
      : resource === 'changeOrders' ? { status: next, submittedDate: row.submittedDate || new Date().toISOString().slice(0, 10) } : { status: next };
    const saved = await updateRecord(a.orgId, a.userId, a.name, def, id, patch, { expectedStatus: String(row.status || '') });
    if (!saved.ok) {
      await release('Details missing.');
      return fail('Please complete the missing details first.', (saved as any).status || 422, { errors: saved.errors });
    }
    row = saved.row; statusChanged = true;
    await recordClaimProgress(a, resource, row);
  }

  const { kind, sent } = DOCUMENT_WORDS[resource];
  try {
    const built = await buildDocumentPdf(a, resource, id);
    if (built.error) { await release('PDF could not be made.'); return built.error; }
    const d = built.document;
    const replyTo = validEmail(d.company.email) || validEmail(a.email) || undefined;
    await sendDocumentEmail({
      to, bcc: body.copy === true ? validEmail(a.email) || undefined : undefined, companyName: d.company.displayName, replyTo, subject,
      ...renderDocumentEmail({ companyName: d.company.displayName, message, filename: d.filename, canReply: !!replyTo }),
      attachment: { filename: d.filename, content: d.bytes },
    });
  } catch (error) {
    console.error('Document email failed', error instanceof Error ? error.message : 'unknown');
    await release(error instanceof Error ? error.message : 'Email delivery failed');
    return fail(`The email could not be sent.${statusChanged ? ` Your ${kind} is marked as ${sent}.` : ''} Please check the address and try again.`, 502, { statusChanged });
  }
  // The client has it now, so a problem saving the note must not look like a failed send.
  const noted = await admin.from('email_outbox').update({ status: 'sent', sent_at: new Date().toISOString(), last_error: null }).eq('id', claim.data.id);
  if (noted.error) console.error('Document email sent but not recorded', noted.error.message);
  return NextResponse.json({ ok: true, to, statusChanged });
}
