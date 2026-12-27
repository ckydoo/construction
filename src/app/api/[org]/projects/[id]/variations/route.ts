/* Extra work on a job. The client's price goes on the variation; what it costs
 * goes on a budget record of its own, which only counts once it is approved. */
import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { isExternal } from '@/lib/catalog';
import { normaliseLines } from '@/lib/financial';
import { billingGuard, capabilityGuard, writeGuard } from '@/lib/guard';
import { loadJobFinance } from '@/lib/job-finance-data';
import { round2, sellingLines } from '@/lib/quote-pricing';
import { createRecord, updateRecord } from '@/lib/records';
import { getResource } from '@/lib/resources';
import { variationLink } from '@/lib/variation-link';

type Ctx = { params: Promise<{ org: string; id: string }> };
const fail = (error: string, status: number, more: object = {}) => NextResponse.json({ error, ...more }, { status });

/** The link a client approves on, for sending another way than by email. */
export async function GET(req: Request, { params }: Ctx) {
  const { org, id } = await params;
  const a = await apiAuth(org); if (!a) return fail('Unauthorized', 401);
  const g = writeGuard(a.config, a.role, 'changeOrders'); if (g) return g;
  if (isExternal(a.role)) return fail('Not available', 403);
  const job = await loadJobFinance(a, id);
  const row = job?.grouped.changeOrders?.find(v => v.id === new URL(req.url).searchParams.get('link'));
  if (!row) return fail('Variation not found', 404);
  if (!['SUBMITTED', 'UNDER_REVIEW'].includes(String(row.status))) return fail('Send this variation for approval first.', 409);
  return NextResponse.json({ link: variationLink(a.orgId, row) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: Request, { params }: Ctx) {
  const { org, id } = await params;
  const a = await apiAuth(org); if (!a) return fail('Unauthorized', 401);
  const body = await req.json().catch(() => ({})), editing = body.id ? String(body.id) : '';
  const g = billingGuard(a, { write: true }) || writeGuard(a.config, a.role, 'changeOrders') || capabilityGuard(a.role, editing ? 'records.update' : 'records.create'); if (g) return g;
  if (isExternal(a.role)) return fail('Not available', 403);
  const job = await loadJobFinance(a, id); if (!job) return fail('Job not found', 404);
  if (job.project.status === 'CLOSED') return fail('This job is closed. Reopen it to add a variation.', 409);
  const old = editing ? job.grouped.changeOrders?.find(v => v.id === editing) : null;
  if (editing && !old) return fail('Variation not found', 404);
  if (old && !['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'REJECTED'].includes(String(old.status))) return fail('This variation is approved, so it can no longer be changed.', 409);

  // Work taken out is typed as it was priced, and saved below zero.
  const omit = body.omit === true, sign = omit ? -1 : 1;
  const markup = Math.min(1000, Math.max(0, Number(body.markup) || 0));
  const typed = normaliseLines(body.items).filter(l => l.description.trim()).map(({ source: _place, ...l }) => ({ ...l, unitPrice: Math.abs(l.unitPrice), total: round2(l.qty * Math.abs(l.unitPrice)) }));
  const signed = <T extends { unitPrice: number; total: number }>(lines: T[]) => omit ? lines.map(l => ({ ...l, unitPrice: -l.unitPrice, total: -l.total, source: 'omit' })) : lines;
  const costs = signed(typed);
  const prices = signed(sellingLines(typed, markup)).map(({ buildUp: _own, ...l }) => l), amount = round2(prices.reduce((t, l) => t + l.total, 0));
  if (!costs.length || !(amount * sign > 0)) return fail(omit ? 'Add the work taken out and its price.' : 'Add the extra work and what it costs.', 422, { errors: { items: omit ? 'Add the work taken out and its price.' : 'Add the extra work and what it costs.' } });
  if (omit && -amount > job.finance.claim.contract) return fail('This takes out more than the whole contract is worth.', 422);
  const send = body.send === true, today = new Date().toISOString().slice(0, 10);
  const values = {
    name: String(body.name || '').trim(), projectId: id, clientId: job.project.clientId || '', currency: job.finance.currency, reason: body.reason || '', timeExtension: body.timeExtension ?? '',
    justification: String(body.justification || '').trim(), items: prices, amount, status: send ? 'SUBMITTED' : 'DRAFT', ...(send ? { submittedDate: today } : {}),
    // Changed terms need a new answer.
    clientDecision: '', clientDecisionBy: '', clientDecisionAt: '', clientNote: '',
  };
  const def = getResource('changeOrders')!;
  const saved: any = old ? await updateRecord(a.orgId, a.userId, a.name, def, editing, values, { expectedStatus: String(old.status) }) : await createRecord(a.orgId, a.userId, a.name, def, values, a.config.limits, a.config.tax);
  if (!saved.ok) return fail(Object.values(saved.errors || {}).join(' ') || 'This variation could not be saved.', saved.status || 422, { errors: saved.errors });

  // The cost never goes on the variation itself, because the client can open that.
  const cost = round2(costs.reduce((t, l) => t + l.total, 0)), budgetDef = getResource('budgets')!;
  const budget = { name: `Variation – ${values.name}`, projectId: id, changeOrderId: saved.row.id, originalBudget: cost, approvedVariations: 0, committed: 0, actualToDate: 0, markup, items: costs, status: 'DRAFT' };
  let costSaved = false;
  if (!writeGuard(a.config, a.role, 'budgets')) {
    const mine = job.grouped.budgets?.find(b => b.changeOrderId === saved.row.id);
    const r: any = mine ? await updateRecord(a.orgId, a.userId, a.name, budgetDef, mine.id, budget) : await createRecord(a.orgId, a.userId, a.name, budgetDef, budget, a.config.limits, a.config.tax);
    costSaved = !!r.ok;
  }
  return NextResponse.json({ row: saved.row, costSaved, link: send ? variationLink(a.orgId, saved.row) : null }, { status: old ? 200 : 201 });
}
