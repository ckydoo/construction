/* Setting up, booking and recording the council's inspections on a job. */
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { buildScope } from '@/lib/access';
import { isExternal } from '@/lib/catalog';
import { changeCouncil, councilOf, type CouncilChange } from '@/lib/council';
import { billingGuard, capabilityGuard, writeGuard } from '@/lib/guard';
import { tellAboutFailedInspection } from '@/lib/job-alerts';
import { getRecord, logActivity } from '@/lib/records';
import { dbError, supabase } from '@/lib/supabase';

const SAID = { setup: 'Changed the council inspections', book: 'Booked a council inspection', result: 'Recorded a council inspection result', clear: 'Cleared a council inspection' };
export async function POST(req: Request, { params }: { params: Promise<{ org: string; id: string }> }) {
  const { org, id } = await params;
  const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
  const a = await apiAuth(org); if (!a) return fail('Unauthorized', 401);
  const g = billingGuard(a, { write: true }) || writeGuard(a.config, a.role, 'projects') || capabilityGuard(a.role, 'records.update'); if (g) return g;
  if (isExternal(a.role)) return fail('Not available', 403);
  const body = await req.json().catch(() => null) as CouncilChange | null;
  if (!body || !Object.hasOwn(SAID, String(body.action))) return fail('Choose what to change.', 400);
  const scope = await buildScope(a);
  if (!await getRecord(a.orgId, 'projects', id, scope)) return fail('Job not found', 404);
  const sb = await supabase();
  // In Zimbabwe it is already tomorrow for the last two hours of the server's day.
  const latest = new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10);
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: job } = await sb.from('records').select('number,title,status,data,updated_at').eq('id', id).eq('organization_id', a.orgId).eq('resource', 'projects').is('deleted_at', null).maybeSingle();
    if (!job) return fail('Job not found', 404);
    if (job.status === 'CLOSED') return fail('This job is closed. Reopen it to change its inspections.', 409);
    const before = councilOf(job.data), r = changeCouncil(before, body, latest, randomUUID);
    if ('error' in r) return fail(r.error, 422);
    const { data: saved, error } = await sb.from('records').update({ data: { ...job.data, council: r.council ? JSON.stringify(r.council) : null } })
      .eq('id', id).eq('organization_id', a.orgId).eq('resource', 'projects').eq('updated_at', job.updated_at).select('id');
    if (error) dbError(error);
    if (!saved?.length) continue;
    const stage = body.action === 'setup' ? undefined : r.council?.stages.find(s => s.id === body.stage);
    await logActivity(a.orgId, a.userId, a.name, 'UPDATE', 'projects', `${SAID[body.action]} on “${job.title}” (${job.number})${stage ? `: ${stage.name}${stage.result ? `, ${stage.result.toLowerCase()}` : stage.booked ? `, ${stage.booked}` : ''}` : ''}`);
    if (stage?.result === 'FAILED' && before?.stages.find(s => s.id === stage.id)?.result !== 'FAILED') await tellAboutFailedInspection(a.orgId, a.userId, { id, name: job.title, manager: job.data?.manager }, stage);
    return NextResponse.json({ council: r.council });
  }
  return fail('Someone else changed this job at the same time. Please try again.', 409);
}
