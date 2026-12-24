/* The parts of a job a cost can belong to. Names only: no prices leave with them. */
import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { isExternal } from '@/lib/catalog';
import { readGuard } from '@/lib/guard';
import { loadJobFinance } from '@/lib/job-finance-data';

export async function GET(_req: Request, { params }: { params: Promise<{ org: string; id: string }> }) {
  const { org, id } = await params;
  const a = await apiAuth(org); if (!a) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const g = readGuard(a.config, a.role, 'projects'); if (g) return g;
  const job = isExternal(a.role) ? null : await loadJobFinance(a, id);
  if (!job) return NextResponse.json({ sections: [] });
  const names = Array.from(new Set(job.finance.work.map(w => w.name)));
  return NextResponse.json({ sections: names.length > 1 ? names : [] }, { headers: { 'Cache-Control': 'no-store' } });
}
