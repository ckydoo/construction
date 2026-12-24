/* A client answers one variation from the signed link they were sent. No account
 * is needed, and nothing else about the job can be read or changed from here. */
import { NextResponse } from 'next/server';
import { normaliseCompanyProfile } from '@/lib/company';
import { normaliseLines } from '@/lib/financial';
import { notifyUsersByCategory, roleUserIds } from '@/lib/notification-service';
import { toRow } from '@/lib/records';
import { hasServiceKey, supabaseAdmin } from '@/lib/supabase';
import { validVariationSignature } from '@/lib/variation-link';
import { WORKFLOW_RULES } from '@/lib/workflow';

type Ctx = { params: Promise<{ id: string }> };
const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
const GONE = { error: 'This link is no longer valid. The variation may have changed, so please ask the builder for a new link.' };

async function open(id: string, signature: string) {
  if (!hasServiceKey() || !/^[0-9a-f-]{36}$/i.test(id) || !signature) return null;
  const { data: rec } = await supabaseAdmin().from('records').select('*').eq('id', id).eq('resource', 'changeOrders').is('deleted_at', null).maybeSingle();
  if (!rec || rec.status === 'DRAFT') return null;
  const row = toRow(rec);
  return validVariationSignature(rec.organization_id, row, signature) ? { rec, row } : null;
}

export async function GET(req: Request, { params }: Ctx) {
  const found = await open((await params).id, new URL(req.url).searchParams.get('k') || ''); if (!found) return reply(GONE, 404);
  const { rec, row } = found, admin = supabaseAdmin();
  const [{ data: org }, { data: job }] = await Promise.all([
    admin.from('organizations').select('*').eq('id', rec.organization_id).maybeSingle(),
    admin.from('records').select('title,data').eq('organization_id', rec.organization_id).eq('resource', 'projects').eq('id', rec.project_id).maybeSingle(),
  ]);
  const config = typeof org?.config === 'string' ? JSON.parse(org.config || '{}') : org?.config || {};
  const company = normaliseCompanyProfile(config.company, { name: org?.name, legalName: org?.legal_name });
  return reply({
    company: company.displayName, phone: company.phone || '', email: company.email || '', job: job?.title || '', number: row.number, name: row.name, reason: row.reason || '', why: row.justification || '',
    days: Number(row.timeExtension) || 0, amount: Number(row.amount) || 0, currency: row.currency || (job?.data as any)?.currency || 'USD',
    lines: normaliseLines(row.items).map(l => ({ description: l.description, detail: l.detail, qty: l.qty, unit: l.unit || '', total: l.total })),
    status: row.status, answer: row.clientDecision || '', answeredBy: row.clientDecisionBy || '', answeredAt: row.clientDecisionAt || '',
  });
}

export async function POST(req: Request, { params }: Ctx) {
  const body = await req.json().catch(() => ({}));
  const found = await open((await params).id, String(body.k || '')); if (!found) return reply(GONE, 404);
  const { rec, row } = found, admin = supabaseAdmin();
  const decision = body.decision === 'APPROVED' ? 'APPROVED' : body.decision === 'DECLINED' ? 'DECLINED' : '', by = String(body.name || '').trim().slice(0, 120), note = String(body.note || '').trim().slice(0, 1000);
  if (!decision) return reply({ error: 'Choose approve or decline.' }, 400);
  if (by.length < 2) return reply({ error: 'Enter your name.' }, 400);
  if (!['SUBMITTED', 'UNDER_REVIEW'].includes(String(rec.status)) || row.clientDecision) return reply({ error: 'This variation has already been answered.' }, 409);

  const data = { ...rec.data, clientDecision: decision, clientDecisionBy: by, clientDecisionAt: new Date().toISOString(), clientNote: note };
  const save = (status: string) => admin.from('records').update({ status, data: { ...data, status } }).eq('id', rec.id).eq('updated_at', rec.updated_at).select('id').maybeSingle();
  const wanted = decision === 'APPROVED' ? 'APPROVED' : 'REJECTED';
  let saved = await save(wanted), waiting = false;
  // Where the database keeps approval to signed-in staff, the answer is still recorded and one of them confirms it.
  if (saved.error && saved.error.code === 'P0001') { waiting = true; saved = await save(String(rec.status)); }
  if (saved.error) { console.error('Variation answer not saved', saved.error.message); return reply({ error: 'Your answer could not be saved. Please try again.' }, 500); }
  if (!saved.data) return reply({ error: 'This variation changed a moment ago. Refresh the page and look again.' }, 409);

  const word = decision === 'APPROVED' ? 'approved' : 'declined', label = `${row.number || ''} ${row.name || ''}`.trim();
  try {
    await admin.from('audit_logs').insert({ organization_id: rec.organization_id, user_id: null, actor: `${by} (client)`, action: decision === 'APPROVED' ? 'APPROVE' : 'UPDATE', resource: 'changeOrders', detail: `Client ${word} variation “${label}”${note ? `: ${note}` : ''}` });
    const roles = Array.from(new Set(WORKFLOW_RULES.find(r => r.resource === 'changeOrders')!.actions.flatMap(x => x.roles)));
    await notifyUsersByCategory(rec.organization_id, await roleUserIds(rec.organization_id, roles), 'approvals', `Variation ${word} by the client`,
      `${by} ${word} ${label}.${waiting && decision === 'APPROVED' ? ' Approve it in Myla to add it to the contract.' : ''}`, decision === 'APPROVED' ? 'SUCCESS' : 'WARNING', `/projects/${rec.project_id}?tab=finances`, `variation-answer:${rec.id}:${data.clientDecisionAt}`);
  } catch { /* the answer is saved; a missed notification must not undo it */ }
  return reply({ ok: true, answer: decision });
}
