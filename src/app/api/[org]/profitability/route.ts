/* Read-only job profitability cockpit. Derives per-job margin, cost-to-complete,
 * billing position and cash gap from the existing record registers. No new
 * table, no business write and no personal display-currency conversion. */
import { NextResponse } from 'next/server';
import { seesProfit } from '@/lib/catalog';
import { apiAuth } from '@/lib/auth';
import { billingGuard, guardModule, readGuard } from '@/lib/guard';
import { loadJobProfitability } from '@/lib/job-profitability';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const a = await apiAuth(org);
  if (!a) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!seesProfit(a.role)) return NextResponse.json({ error: 'Your role cannot view this module' }, { status: 403 });
  const g = billingGuard(a) || guardModule(a.config, 'reports') || readGuard(a.config, a.role, 'projects');
  if (g) return g;
  return NextResponse.json(await loadJobProfitability(a, org), { headers: { 'Cache-Control': 'no-store' } });
}
