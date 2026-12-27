/* A claim for work done. The person says how much is done; the amounts are
 * always worked out here from the contract and the earlier claims. */
import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { isExternal } from '@/lib/catalog';
import { billingGuard, capabilityGuard, readGuard, writeGuard } from '@/lib/guard';
import { claimRecords, workClaimed, workOutClaim, type ClaimEntry } from '@/lib/job-finance';
import { loadJobFinance } from '@/lib/job-finance-data';
import { recordClaimProgress } from '@/lib/claim-progress';
import { createRecord, logActivity, updateRecord } from '@/lib/records';
import { getResource } from '@/lib/resources';
import { resolveWorkflowAction, validateWorkflowCreate, validateWorkflowTransition } from '@/lib/workflow';

type Ctx = { params: Promise<{ org: string; id: string }> };
const fail = (error: string, status: number, more: object = {}) => NextResponse.json({ error, ...more }, { status });
const day = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null;

/** The claim as it stood before `?editing=<id>`, so a draft can be opened again. */
export async function GET(req: Request, { params }: Ctx) {
  const { org, id } = await params;
  const a = await apiAuth(org); if (!a) return fail('Unauthorized', 401);
  const g = readGuard(a.config, a.role, 'projects'); if (g) return g;
  if (isExternal(a.role)) return fail('Not available', 403);
  const editing = new URL(req.url).searchParams.get('editing') || undefined;
  const job = await loadJobFinance(a, id, editing); if (!job) return fail('Job not found', 404);
  const record = editing ? claimRecords(job.grouped.arInvoices || [], job.grouped.paymentApps || []).find(r => r.id === editing) || null : null;
  if (editing && !record) return fail('This claim is no longer available.', 404);
  return NextResponse.json({
    project: { id, name: job.project.name, number: job.project.number, status: job.project.status, clientId: job.project.clientId || '' },
    currency: job.finance.currency, claim: job.finance.claim, record,
    can: { invoice: !writeGuard(a.config, a.role, 'arInvoices'), certificate: !writeGuard(a.config, a.role, 'paymentApps'), certify: !writeGuard(a.config, a.role, 'paymentApps') && resolveWorkflowAction('paymentApps', 'SUBMITTED', 'certify', a.role).ok },
  }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: Request, { params }: Ctx) {
  const { org, id } = await params;
  const a = await apiAuth(org); if (!a) return fail('Unauthorized', 401);
  const body = await req.json().catch(() => ({}));
  const resource = body.document === 'certificate' ? 'paymentApps' : 'arInvoices', def = getResource(resource)!;
  const g = billingGuard(a, { write: true }) || writeGuard(a.config, a.role, resource) || capabilityGuard(a.role, body.editing ? 'records.update' : 'records.create'); if (g) return g;
  if (isExternal(a.role)) return fail('Not available', 403);
  const editing = body.editing ? String(body.editing) : undefined;
  // The consultant agreed another amount: the claim is worked out again from what they certified.
  const certify = body.certify === true;
  if (certify) {
    if (!editing || resource !== 'paymentApps') return fail('Open the payment certificate first.', 400);
    const may = resolveWorkflowAction('paymentApps', 'SUBMITTED', 'certify', a.role); if (!may.ok) return fail(may.error, may.status);
  }
  const job = await loadJobFinance(a, id, editing); if (!job) return fail('Job not found', 404);
  const { project, grouped, finance } = job;
  if (project.status === 'CLOSED') return fail('This job is closed. Reopen it to claim more work.', 409);
  if (!finance.work.length) return fail('Give this job a contract value first.', 422);
  // Someone else may have claimed the same work while this page was open.
  if (Number(body.previous) !== finance.claimed) return fail('Another claim was saved on this job while you were working. Refresh to see it, then enter this one again.', 409);
  const entry: ClaimEntry = {};
  for (const [k, v] of Object.entries(body.entry || {})) if (v !== null && v !== '' && Number.isFinite(Number(v))) entry[k] = Number(v);
  const vatPct = resource === 'arInvoices' ? Number(body.vatPct ?? finance.claim.vatPct) || 0 : 0;
  const r = workOutClaim(finance.claim, entry, { vatPct, retentionPct: body.retentionPct == null ? undefined : Number(body.retentionPct) });
  if (!(r.claim > 0)) return fail('Enter how much more work is done. This claim is still zero.', 422);
  if (r.net < 0) return fail('The deductions are more than the work claimed.', 422);

  const draft = body.finish !== true, status = certify ? 'CERTIFIED' : draft ? 'DRAFT' : resource === 'arInvoices' ? 'ISSUED' : 'SUBMITTED';
  const today = new Date().toISOString().slice(0, 10), no = finance.claim.number, periodEnd = day(body.periodEnd) || today;
  const values: Record<string, any> = {
    name: `Claim ${no} – ${project.name || project.number}`, projectId: id, clientId: project.clientId || '', items: r.lines, notes: String(body.notes || '').trim().slice(0, 3000), periodEnd, status,
    ...(resource === 'arInvoices'
      ? { kind: 'CLAIM', claimNo: no, currency: finance.currency, invoiceDate: today, dueDate: day(body.dueDate), vatPct }
      : { certificateNo: no, currency: finance.currency, previousCertified: r.previous, grossCertified: r.claim, retentionHeld: r.retention, advanceRecoupment: r.deposit + r.earlier,
        workValue: r.rows.filter(x => x.key.startsWith('work:')).reduce((t, x) => t + x.done, 0), variationsValue: r.rows.filter(x => x.key.startsWith('var:')).reduce((t, x) => t + x.done, 0) }),
  };
  let saved: any;
  if (editing) {
    const old = claimRecords(grouped.arInvoices || [], grouped.paymentApps || []).find(x => x.id === editing);
    if (!old || old._resource !== resource) return fail('This claim is no longer available.', 404);
    const from = certify ? 'SUBMITTED' : 'DRAFT';
    if (old.status !== from) return fail(certify ? 'This certificate is no longer waiting to be certified.' : 'Only a draft claim can be changed.', 409);
    const later = claimRecords(grouped.arInvoices || [], grouped.paymentApps || [], editing).some(x => Number(x.claimNo ?? x.certificateNo) > Number(old.claimNo ?? old.certificateNo));
    if (later) return fail(certify ? 'A later claim was built on this one. Delete or cancel the later claim, certify this one, then start the later claim again.' : 'A later claim was built on this one, so it can no longer be changed.', 409);
    if (certify) Object.assign(values, { claimedAmount: Number(old.claimedAmount) || workClaimed(old), notes: old.notes || '', periodEnd: old.periodEnd || periodEnd });
    const step = validateWorkflowTransition(resource, 'DRAFT', status, a.role); if (!draft && !certify && !step.ok) return fail(step.error, step.status);
    saved = await updateRecord(a.orgId, a.userId, a.name, def, editing, values, { expectedStatus: from });
  } else {
    const allowed = validateWorkflowCreate(resource, status, a.role); if (!allowed.ok) return fail(allowed.error, allowed.status);
    saved = await createRecord(a.orgId, a.userId, a.name, def, values, a.config.limits, a.config.tax);
  }
  if (!saved.ok) return fail(Object.values(saved.errors || {}).join(' ') || 'This claim could not be saved.', saved.status || 422, { errors: saved.errors });
  if (certify) await logActivity(a.orgId, a.userId, a.name, 'APPROVE', resource, `Payment certificate certified: ${saved.row.number}, work ${finance.currency} ${r.claim} of ${finance.currency} ${values.claimedAmount} claimed`);
  await recordClaimProgress(a, resource, saved.row);
  return NextResponse.json({ row: saved.row, resource }, { status: editing ? 200 : 201 });
}
