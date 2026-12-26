/* An invoice for retention that is due back from the client. Saved as a draft. */
import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { isExternal } from '@/lib/catalog';
import { billingGuard, capabilityGuard, writeGuard } from '@/lib/guard';
import { loadJobFinance } from '@/lib/job-finance-data';
import { createRecord } from '@/lib/records';
import { getResource } from '@/lib/resources';

export async function POST(req: Request, { params }: { params: Promise<{ org: string; id: string }> }) {
  const { org, id } = await params;
  const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
  const a = await apiAuth(org); if (!a) return fail('Unauthorized', 401);
  const g = billingGuard(a, { write: true }) || writeGuard(a.config, a.role, 'arInvoices') || capabilityGuard(a.role, 'records.create'); if (g) return g;
  if (isExternal(a.role)) return fail('Not available', 403);
  const body = await req.json().catch(() => ({})), job = await loadJobFinance(a, id); if (!job) return fail('Job not found', 404);
  const amount = Math.round(Number(body.amount) * 100) / 100, { retention, claim, currency } = job.finance;
  if (!(amount > 0)) return fail('Enter the amount to release.', 422);
  if (retention.drafted > 0 && amount > Math.round((retention.left - retention.drafted) * 100) / 100) return fail('A release for part or all of this is already saved as a draft invoice. Send, change or delete that draft first.', 422);
  if (amount > retention.left) return fail('This is more than the retention still held.', 422);
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  // Retention was taken off before VAT, so VAT is charged when it is released.
  const saved = await createRecord(a.orgId, a.userId, a.name, getResource('arInvoices')!, {
    name: `Retention release – ${job.project.name || job.project.number}`, kind: 'RETENTION', projectId: id, clientId: job.project.clientId || '', currency,
    invoiceDate: day(0), dueDate: day(30), vatPct: claim.vatPct, status: 'DRAFT', items: [{ description: 'Release of retention', detail: '', qty: 1, unit: 'sum', unitPrice: amount, total: amount }],
  }, a.config.limits, a.config.tax);
  if (!saved.ok) return fail(Object.values(saved.errors || {}).join(' ') || 'This invoice could not be saved.', saved.status || 422);
  return NextResponse.json({ row: saved.row }, { status: 201 });
}
