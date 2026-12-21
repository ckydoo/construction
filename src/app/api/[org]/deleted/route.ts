/* Deleted records: list them, and bring one back. */
import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { getResource } from '@/lib/resources';
import { billingGuard, capabilityGuard, deleteGuard } from '@/lib/guard';
import { buildScope, visibleResources } from '@/lib/access';
import { listDeleted, restoreRecord } from '@/lib/records';

type Ctx = { params: Promise<{ org: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const a = await apiAuth((await params).org); if (!a) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const g = billingGuard(a) || capabilityGuard(a.role, 'records.delete'); if (g) return g;
  const resources = visibleResources(a).filter(r => !deleteGuard(a.config, a.role, r));
  const rows = await listDeleted(a.orgId, resources, await buildScope(a));
  return NextResponse.json({ rows: rows.map(r => ({ ...r, label: getResource(r.resource)?.singular || r.resource })) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: Request, { params }: Ctx) {
  const a = await apiAuth((await params).org); if (!a) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => null);
  const def = getResource(String(body?.resource || ''));
  if (!def || !body?.id) return NextResponse.json({ error: 'Choose a record to restore' }, { status: 400 });
  const g = billingGuard(a, { write: true }) || deleteGuard(a.config, a.role, def.id) || capabilityGuard(a.role, 'records.delete'); if (g) return g;
  const r = await restoreRecord(a.orgId, a.userId, a.name, def, String(body.id), await buildScope(a), a.config.limits);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
}
