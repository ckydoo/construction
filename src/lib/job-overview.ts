/* What a job page says first: is the cost in step with the work, and what is
 * waiting for this person. Pure, so the wording can be checked without a page. */
import { round2 } from './round';
import type { CurrencyConfig } from './currency';
import { toBase } from './currency';
import { canWrite, isExternal } from './catalog';
import { isLate, outstandingOf } from './list-views';
import { daysLate, lateText, phraseFor } from './my-work';
import { recognisedBill } from './payables';
import { countedBudgets } from './job-finance';
import { RESOURCE_MAP } from './resources';
import { WORKFLOW_RULES, allowedWorkflowActions } from './workflow';

type Row = Record<string, any>;
const up = (v: unknown) => String(v || '').toUpperCase();

export type JobHealth = { text: string; done: number; used: number | null; tone: 'ok' | 'ahead' | 'over' };
export function jobHealth(progress: unknown, cost: number | undefined, budget: number | undefined): JobHealth {
  const done = Math.round(Math.min(100, Math.max(0, Number(progress) || 0)));
  if (cost === undefined || !budget || budget <= 0) return { text: done ? `${done}% of the work is done.` : 'No progress recorded yet.', done, used: null, tone: 'ok' };
  const used = Math.round(cost / budget * 100);
  const facts = `${used}% of the budget is used and ${done}% of the work is done.`;
  if (cost > budget) return { text: `Cost is over the budget: ${facts}`, done, used, tone: 'over' };
  if (!used && !done) return { text: 'No cost or progress recorded yet.', done, used, tone: 'ok' };
  if (used > done + 5) return { text: `Cost is ahead of progress: ${facts}`, done, used, tone: 'ahead' };
  return { text: `Cost is in step with progress: ${facts}`, done, used, tone: 'ok' };
}

export type RecordSummary = { count: number; total: number | null; note: string | null; urgent: boolean };
const DEAD = ['VOID', 'CANCELLED', 'REJECTED', 'REVERSED'];
/** One line per kind of record on the job: how many, what they add up to and what is waiting. */
export function recordSummaries(grouped: Record<string, Row[]>, cfg: CurrencyConfig, currency: string, today: string): Record<string, RecordSummary> {
  const out: Record<string, RecordSummary> = {};
  for (const [resource, rows] of Object.entries(grouped)) {
    if (resource === 'payments') continue;
    const def = RESOURCE_MAP[resource], rule = WORKFLOW_RULES.find(r => r.resource === resource);
    const key = def?.amountKey, live = rows.filter(r => !DEAD.includes(up(r.status)));
    const late = rows.filter(r => isLate(resource, r, today)).length;
    const waiting = rule ? rows.filter(r => rule.pending.includes(up(r.status))).length : 0;
    out[resource] = {
      count: rows.length,
      total: key && rows.length ? round2(live.reduce((t, r) => t + toBase(r[key], r.currency || currency, cfg), 0)) : null,
      note: late ? `${late} overdue` : waiting ? `${waiting} ${phraseFor(resource).kind === 'approve' ? 'to approve' : 'open'}` : null,
      urgent: late > 0,
    };
  }
  return out;
}

/** Placed with suppliers but not billed yet. Bills are matched to the order they name. */
export function orderedNotBilled(orders: Row[], bills: Row[], cfg: CurrencyConfig, currency: string): number {
  const billed = new Map<string, number>();
  for (const b of bills.filter(recognisedBill)) if (b.purchaseOrderId) billed.set(b.purchaseOrderId, (billed.get(b.purchaseOrderId) || 0) + toBase(b.total, b.currency || currency, cfg));
  return round2(orders.filter(o => ['APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED'].includes(up(o.status)))
    .reduce((t, o) => t + Math.max(0, toBase(o.amount, o.currency || currency, cfg) - (billed.get(o.id) || 0)), 0));
}

export function owedByClient(invoices: Row[], cfg: CurrencyConfig, currency: string, today: string) {
  const late = invoices.filter(i => isLate('arInvoices', i, today) && outstandingOf(i) > 0);
  return {
    outstanding: round2(invoices.reduce((t, i) => t + toBase(outstandingOf(i), i.currency || currency, cfg), 0)),
    daysOverdue: Math.max(0, ...late.map(i => daysLate(String(i.dueDate).slice(0, 10), Date.parse(today)))),
  };
}

export type Attention = { key: string; icon: string; title: string; detail: string; button: string; href: string };
/** Invoices written but not sent to the client yet. */
export const draftInvoices = (rows: Row[] = []) => rows.filter(i => up(i.status || 'DRAFT') === 'DRAFT' && Number(i.total) > 0);
/** What this person can act on now. Records waiting for someone else are left out. */
export function jobAttention({ grouped, role, currency, today, format, day }: {
  grouped: Record<string, Row[]>; role: string; currency: string; today: string;
  format: (amount: number, currency?: string) => string; day: (value: unknown) => string;
}): Attention[] {
  if (isExternal(role)) return [];
  const out: Attention[] = [];
  const open = (resource: string, id: string) => `/m/${resource}?open=${encodeURIComponent(id)}`;
  if (canWrite(role, 'arInvoices')) for (const i of (grouped.arInvoices || []).filter(x => isLate('arInvoices', x, today) && outstandingOf(x) > 0).sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate))))
    out.push({ key: i.id, icon: 'Wallet', title: `Send a payment reminder, ${format(outstandingOf(i), i.currency || currency)}`, detail: [i.number, i.name, `due ${day(i.dueDate)}`].filter(Boolean).join(' · '), button: 'Remind', href: `${open('arInvoices', i.id)}&send=1` });
  if (canWrite(role, 'arInvoices')) for (const i of draftInvoices(grouped.arInvoices))
    out.push({ key: i.id, icon: 'Send', title: `Send the ${i.kind === 'DEPOSIT' ? 'deposit invoice' : 'invoice'}, ${format(Number(i.total) || 0, i.currency || currency)}`, detail: [i.number, 'not sent yet'].filter(Boolean).join(' · '), button: 'Open', href: open('arInvoices', i.id) });
  for (const rule of WORKFLOW_RULES) for (const row of grouped[rule.resource] || []) {
    if (!allowedWorkflowActions(rule.resource, up(row.status), role).length) continue;
    const words = phraseFor(rule.resource), amount = rule.amountKey ? Number(row[rule.amountKey]) || 0 : 0;
    const due = rule.resource === 'timesheets' ? null : row[rule.dateKeys[0]];
    const late = rule.dateKeys[0] === 'dueDate' && due ? daysLate(String(due).slice(0, 10), Date.parse(today)) : 0;
    out.push({ key: row.id, icon: rule.icon, title: `${words.verb} ${words.one}: ${row[RESOURCE_MAP[rule.resource].titleKey] || row.title || row.number}${amount ? `, ${format(amount, row.currency || currency)}` : ''}`,
      detail: [row.number, late ? lateText(late) : ''].filter(Boolean).join(' · '), button: words.button,
      href: words.kind === 'approve' ? `/my-work?show=${rule.resource}` : open(rule.resource, row.id) });
  }
  const week = new Date(Date.parse(today) + 7 * 86_400_000).toISOString().slice(0, 10);
  for (const t of (grouped.tasks || []).filter(x => ['NOT_STARTED', 'IN_PROGRESS', 'ON_HOLD'].includes(up(x.status)) && String(x.plannedEnd || '') >= '1900' && x.plannedEnd <= week).sort((a, b) => String(a.plannedEnd).localeCompare(String(b.plannedEnd)))) {
    const late = daysLate(t.plannedEnd, Date.parse(today));
    out.push({ key: t.id, icon: 'CheckSquare', title: `${t.name || t.title} ${late ? 'is late' : `is due ${t.plannedEnd === today ? 'today' : day(t.plannedEnd)}`}`, detail: ['Task', late ? lateText(late) : up(t.status) === 'NOT_STARTED' ? 'not started' : ''].filter(Boolean).join(' · '), button: 'Open', href: open('tasks', t.id) });
  }
  return out;
}

export type BudgetRow = { key: string; name: string; budget: number; cost: number | null };
/** Budget lines that count, in the reporting currency. Cost per line is only known when it was entered on the line. */
export function budgetRows(budgets: Row[], cfg: CurrencyConfig, currency: string, costOnLines: boolean, changeOrders: Row[] = []): BudgetRow[] {
  return countedBudgets(budgets, changeOrders).map(b => ({
    key: b.id, name: b.name || b.title || b.number, budget: round2(toBase((Number(b.originalBudget) || 0) + (Number(b.approvedVariations) || 0), b.currency || currency, cfg)),
    cost: costOnLines ? round2(toBase(b.actualToDate, b.currency || currency, cfg)) : null,
  }));
}
