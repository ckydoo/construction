/* A subcontractor's claim, or the release of their retention. Both are saved as
 * a supplier bill linked to the subcontract, so they are paid like any other. */
import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { buildScope, rowsForScoped } from '@/lib/access';
import { isExternal } from '@/lib/catalog';
import { billingGuard, capabilityGuard, readGuard, writeGuard } from '@/lib/guard';
import { money } from '@/lib/format';
import { createRecord, getRecord } from '@/lib/records';
import { getResource } from '@/lib/resources';
import { subcontractSummaries, workOutSubcontract } from '@/lib/subcontracts';

const day = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null;
export async function POST(req: Request, { params }: { params: Promise<{ org: string; id: string }> }) {
  const { org, id } = await params;
  const fail = (error: string, status: number, more: object = {}) => NextResponse.json({ error, ...more }, { status });
  const a = await apiAuth(org); if (!a) return fail('Unauthorized', 401);
  const g = billingGuard(a, { write: true }) || readGuard(a.config, a.role, 'contracts') || writeGuard(a.config, a.role, 'apBills') || capabilityGuard(a.role, 'records.create'); if (g) return g;
  if (isExternal(a.role)) return fail('Not available', 403);
  const body = await req.json().catch(() => ({})), scope = await buildScope(a);
  const project = await getRecord(a.orgId, 'projects', id, scope), contract = await getRecord(a.orgId, 'contracts', String(body.contractId || ''), scope);
  if (!project || !contract || contract.projectId !== id) return fail('Subcontract not found', 404);
  if (project.status === 'CLOSED' && !body.release) return fail('This job is closed. Reopen it to record more work.', 409);
  const bills = (await rowsForScoped(a, scope, 'apBills', id)).filter(b => b.contractId === contract.id);
  const firm = contract.counterparty ? await getRecord(a.orgId, 'subcontractors', String(contract.counterparty), scope).catch(() => null) : null;
  const company = String(firm?.name || firm?.title || ''), sub = subcontractSummaries([contract], bills, new Map([[String(contract.counterparty), company]]))[0];
  if (!sub) return fail('This is not an open subcontract.', 409);
  if (sub.status === 'DRAFT') return fail('This subcontract is still a draft. Mark it as active first.', 409);
  // Someone else may have saved a bill for the same work while this was open.
  if (Number(body.previous) !== (body.release ? sub.held : sub.claimed)) return fail('Another bill was saved for this subcontract while you were working. Close this, then start again.', 409);

  const today = new Date().toISOString().slice(0, 10), currency = project.currency || a.org.baseCurrency || 'USD', m = (v: number) => money(v, currency), who = company || sub.name;
  const line = (description: string, detail: string, total: number, source?: string) => ({ description, detail, qty: 1, unit: 'sum', unitPrice: total, total, ...(source ? { source } : {}) });
  let name: string, items: object[];
  if (body.release) {
    const amount = Math.round(Number(body.release) * 100) / 100;
    if (!(amount > 0)) return fail('Enter the amount to release.', 422);
    if (amount > sub.held) return fail(`Only ${m(sub.held)} is held for this subcontractor.`, 422);
    name = `Retention release – ${who}`; items = [line('Release of retention', sub.name, amount, 'retention')];
  } else {
    const r = workOutSubcontract(sub, Number(body.done), Number(body.retentionPct));
    if (!(r.claim > 0)) return fail('Enter how much work is done to date. It must be more than was claimed before.', 422);
    name = `${who}, claim ${sub.claims + 1}`;
    items = [line(sub.name || 'Work done', `${m(r.previous + r.claim)} done to date, ${m(r.previous)} claimed before`, r.claim), ...(r.retention ? [line(`Less retention, ${Number(body.retentionPct)}%`, 'Held until it is due for release', -r.retention, 'retention')] : [])];
  }
  const saved: any = await createRecord(a.orgId, a.userId, a.name, getResource('apBills')!, {
    name, projectId: id, contractId: contract.id, section: String(body.section || '').trim(), supplierName: who, vendorInvoiceNo: String(body.invoiceNo || '').trim(),
    billDate: day(body.billDate) || today, dueDate: day(body.dueDate), currency, items, status: body.finish === true ? 'ISSUED' : 'DRAFT',
  }, a.config.limits, a.config.tax);
  if (!saved.ok) return fail(Object.values(saved.errors || {}).join(' ') || 'This could not be saved.', saved.status || 422, { errors: saved.errors });
  return NextResponse.json({ row: saved.row, warning: saved.warning }, { status: 201 });
}
