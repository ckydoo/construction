import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { buildScope } from '@/lib/access';
import { canCapability, canWrite, isExternal, isFullAccess } from '@/lib/catalog';
import { fetchAll } from '@/lib/fetch';
import { readGuard } from '@/lib/guard';
import { PAPER_RESOURCES } from '@/lib/papers';
import { loadPapers } from '@/lib/papers-data';

export async function GET(_req: Request, { params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const a = await apiAuth(org); if (!a) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const g = readGuard(a.config, a.role, 'documents'); if (g) return g;
  if (isExternal(a.role)) return NextResponse.json({ error: 'Not available' }, { status: 403 });
  const papers = await loadPapers(a, await buildScope(a)), own = papers.filter(p => p.resource === 'documents').map(p => p.id);
  const files: Record<string, { id: string; name: string }> = {};
  for (let i = 0; i < own.length; i += 100) for (const f of await fetchAll('attachments', q => q.eq('organization_id', a.orgId).eq('resource', 'documents').eq('is_latest', true).in('record_id', own.slice(i, i + 100)), 'id,record_id,file_name')) files[f.record_id] = { id: f.id, name: f.file_name };
  return NextResponse.json({
    papers, files, canEdit: PAPER_RESOURCES.filter(r => canWrite(a.role, r) && canCapability(a.role, 'records.update')),
    // A paper that belongs to no job is only seen by owners and admins, so only they add one.
    canAdd: isFullAccess(a.role), zimbabwe: /^(zw|zimbabwe)$/i.test(String(a.org.country || '').trim()),
  }, { headers: { 'Cache-Control': 'no-store' } });
}
