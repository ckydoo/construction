import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { getResource } from '@/lib/resources';
import { readGuard, writeGuard, deleteGuard, capabilityGuard, billingGuard, saveRefused } from '@/lib/guard';
import { buildScope } from '@/lib/access';
import { getRecord, updateRecord, deleteRecord } from '@/lib/records';
import { recordClaimProgress } from '@/lib/claim-progress';
import { commentView, attachmentView } from '@/lib/views';
import { claimAmountsEdited } from '@/lib/job-finance';
import { validateWorkflowTransition } from '@/lib/workflow';

type Ctx = { params: Promise<{ org: string; resource: string; id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { org, resource, id } = await params;
  const a = await apiAuth(org); const def = getResource(resource);
  if (!a || !def) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const g = readGuard(a.config, a.role, resource); if (g) return g;
  const scope = await buildScope(a);
  const row = await getRecord(a.orgId, resource, id, scope);
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const sb = await supabase();
  const [c, f] = await Promise.all([
    sb.from('comments').select('*').eq('record_id', id).eq('organization_id', a.orgId).order('created_at', { ascending: true }),
    sb.from('attachments').select('*').eq('record_id', id).eq('organization_id', a.orgId).order('created_at', { ascending: false }),
  ]);
  return NextResponse.json({
    row,
    comments: (c.data || []).map(commentView),
    files: (f.data || []).map(attachmentView),
  });
}

export async function PATCH(req: Request, { params }: Ctx) {
  const { org, resource, id } = await params;
  const a = await apiAuth(org); const def = getResource(resource);
  if (!a || !def) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const g = billingGuard(a, {write:true}) || writeGuard(a.config, a.role, resource) || capabilityGuard(a.role, 'records.update'); if (g) return g;
  const scope = await buildScope(a);
  const prior = await getRecord(a.orgId, resource, id, scope);
  if (!prior) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await req.json();
  // A waiting-for-approval record cannot be pushed to an arbitrary status by
  // editing a dropdown or calling the API directly. Use the work-item action.
  const nextStatus = body && typeof body === 'object' ? String(body.status || '') : '';
  const transition = validateWorkflowTransition(resource, String(prior.status || ''), nextStatus, a.role);
  if (!transition.ok) return NextResponse.json({ error: transition.error, workflowGuarded: true }, { status: transition.status });
  const locked = body && typeof body === 'object' ? claimAmountsEdited(resource, prior, body) : null;
  if (locked) return NextResponse.json({ error: Object.values(locked)[0], errors: locked }, { status: 409 });
  let result: Awaited<ReturnType<typeof updateRecord>>;
  try { result = await updateRecord(a.orgId, a.userId, a.name, def, id, body); }
  catch (e) { return saveRefused(e); }
  if (!result.ok) return NextResponse.json({ error: 'Validation failed', errors: result.errors }, { status: (result as any).status || 400 });
  if (result.row.status !== prior.status) await recordClaimProgress(a, resource, result.row);
  return NextResponse.json({ row: result.row, warning: result.warning });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const { org, resource, id } = await params;
  const a = await apiAuth(org); const def = getResource(resource);
  if (!a || !def) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const g = billingGuard(a, {write:true}) || deleteGuard(a.config, a.role, resource) || capabilityGuard(a.role, 'records.delete'); if (g) return g;
  const scope = await buildScope(a);
  if (!(await getRecord(a.orgId, resource, id, scope))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const result = await deleteRecord(a.orgId, a.userId, a.name, def, id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: ('status' in result && result.status) || 404 });
  return NextResponse.json({ ok: true });
}
