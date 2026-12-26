/* A signed-in client answers a variation on one of their own jobs. Staff are
 * refused, whatever their role, so nobody can answer in the client's name. */
import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { buildScope } from '@/lib/access';
import { billingGuard, readGuard } from '@/lib/guard';
import { getRecord } from '@/lib/records';
import { hasServiceKey, supabaseAdmin } from '@/lib/supabase';
import { answerVariation } from '@/lib/variation-answer';

export async function POST(req: Request, { params }: { params: Promise<{ org: string; id: string }> }) {
  const { org, id } = await params;
  const no = (error: string, status: number) => NextResponse.json({ error }, { status });
  const a = await apiAuth(org); if (!a) return no('Unauthorized', 401);
  if (a.role !== 'CLIENT_EXTERNAL') return no('Only the client can answer this variation.', 403);
  const g = billingGuard(a, { write: true }) || readGuard(a.config, a.role, 'changeOrders'); if (g) return g;
  if (!hasServiceKey()) return no('Your answer could not be saved. Please ask the builder for the approval link.', 503);
  // Drafts and other clients' jobs are not in this scope.
  const seen = await getRecord(a.orgId, 'changeOrders', id, await buildScope(a));
  if (!seen) return no('This variation is no longer available.', 404);
  const body = await req.json().catch(() => ({}));
  const { data: rec } = await supabaseAdmin().from('records').select('*').eq('organization_id', a.orgId).eq('resource', 'changeOrders').eq('id', id).is('deleted_at', null).maybeSingle();
  // The work and price must be exactly what was on their screen when they answered.
  if (!rec || !body.updatedAt || new Date(body.updatedAt).getTime() !== new Date(rec.updated_at).getTime()) return no('This variation changed a moment ago. Refresh the page and look again.', 409);
  const r = await answerVariation(rec, { decision: body.decision, by: a.name, note: body.note, userId: a.userId });
  return r.ok ? NextResponse.json({ ok: true, answer: r.answer }) : no(r.error, r.status);
}
