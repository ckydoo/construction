/* A client answers one variation from the signed link they were sent. No account
 * is needed, and nothing else about the job can be read or changed from here. */
import { NextResponse } from 'next/server';
import { normaliseCompanyProfile } from '@/lib/company';
import { normaliseLines } from '@/lib/financial';
import { toRow } from '@/lib/records';
import { hasServiceKey, supabaseAdmin } from '@/lib/supabase';
import { answerVariation } from '@/lib/variation-answer';
import { validVariationSignature } from '@/lib/variation-link';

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
  const { rec } = found;
  const by = String(body.name || '').trim().slice(0, 120);
  if (by.length < 2) return reply({ error: 'Enter your name.' }, 400);
  const r = await answerVariation(rec, { decision: body.decision, by, note: body.note });
  return r.ok ? reply({ ok: true, answer: r.answer }) : reply({ error: r.error }, r.status);
}
