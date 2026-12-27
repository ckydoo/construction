/* Wording and grouping for Home and My work. Both screens describe the same
 * waiting records, so they share one set of words. No data is fetched here. */
import type { WorkItem } from './workflow';
import type { DraftInvoice, LateInvoice } from './late-invoices';

type Phrase = { verb: string; one: string; many: string; button: string; kind: 'approve' | 'do' };
const p = (verb: string, one: string, many: string, kind: Phrase['kind'] = 'approve', button = 'Review'): Phrase => ({ verb, one, many, button, kind });
const PHRASES: Record<string, Phrase> = {
  purchaseOrders: p('Approve', 'order', 'orders'),
  requisitions: p('Approve', 'material request', 'material requests'),
  changeOrders: p('Approve', 'variation', 'variations'),
  paymentApps: p('Certify', 'payment certificate', 'payment certificates'),
  expenses: p('Approve', 'expense claim', 'expense claims'),
  timesheets: p('Approve', 'time sheet', 'time sheets'),
  leaveRequests: p('Approve', 'leave request', 'leave requests'),
  submittals: p('Review', 'drawing or material', 'drawings and materials'),
  rfis: p('Answer', 'site query', 'site queries', 'do', 'Answer'),
  incidents: p('Follow up', 'safety incident', 'safety incidents', 'do', 'Open'),
  ncrs: p('Fix', 'quality fault', 'quality faults', 'do', 'Open'),
  punchLists: p('Close', 'snag', 'snags', 'do', 'Open'),
};
export const phraseFor = (resource: string): Phrase => PHRASES[resource] || p('Check', 'record', 'records', 'do', 'Open');
export const isApproval = (resource: string) => phraseFor(resource).kind === 'approve';

const DAY = 86_400_000;
export function daysLate(dueAt: string | null, now = Date.now()): number {
  if (!dueAt) return 0;
  return Math.max(0, Math.floor((now - Date.parse(dueAt)) / DAY));
}
export function lateText(days: number): string { return days > 0 ? `${days} day${days === 1 ? '' : 's'} late` : ''; }

export type WorkGroup = { resource: string; label: string; icon: string; items: WorkItem[] };
/** Keeps the queue's order: the group holding the most overdue record comes first. */
export function groupWork(items: WorkItem[]): WorkGroup[] {
  const groups = new Map<string, WorkGroup>();
  for (const item of items) {
    const g = groups.get(item.resource) || { resource: item.resource, label: item.resourceLabel, icon: item.icon, items: [] };
    g.items.push(item); groups.set(item.resource, g);
  }
  return [...groups.values()];
}

export type SheetBatch = { key: string; projectName: string | null; weekEnd: string | null; hours: number; items: WorkItem[] };
/** Time sheets arrive one per person. They are checked per job and week. */
export function timesheetBatches(items: WorkItem[]): SheetBatch[] {
  const out = new Map<string, SheetBatch>();
  for (const item of items) {
    const key = `${item.projectName || ''}|${item.weekEnd || ''}`;
    const b = out.get(key) || { key, projectName: item.projectName, weekEnd: item.weekEnd || null, hours: 0, items: [] };
    b.items.push(item); b.hours += Number(item.hours) || 0; out.set(key, b);
  }
  return [...out.values()];
}

export type HomeTask = { key: string; icon: string; title: string; detail: string; button: string; href: string };
type Format = (amount: number, currency?: string, compact?: boolean) => string;

/** One line per kind of work, so forty time sheets take one row and not forty. */
export function homeTasks({ items, late, drafts = [], base, toBase, format }: {
  items: WorkItem[]; late: LateInvoice[]; drafts?: DraftInvoice[];
  base: string; toBase: (amount: number, currency: string) => number; format: Format;
}): HomeTask[] {
  const tasks = groupWork(items.filter(i => i.canAct)).map<HomeTask>(g => {
    const words = phraseFor(g.resource), n = g.items.length, first = g.items[0];
    const total = g.resource === 'timesheets' ? 0 : g.items.reduce((t, i) => t + (i.amount ? toBase(i.amount, i.currency) : 0), 0);
    const oldest = Math.max(...g.items.map(i => daysLate(i.dueAt)));
    const lateCount = g.items.filter(i => i.overdue).length;
    const hours = g.items.reduce((t, i) => t + (Number(i.hours) || 0), 0);
    const detail = n === 1
      ? [first.number, first.title !== first.number ? first.title : '', first.projectName, lateText(oldest)]
      : [hours ? `${hours.toLocaleString('en-GB')} hours` : '', lateCount ? `${lateCount === n ? 'All' : lateCount} late` : '', oldest ? `oldest ${lateText(oldest)}` : 'None are late'];
    return {
      key: g.resource, icon: g.icon, button: words.button, href: `/my-work?show=${g.resource}`,
      title: `${words.verb} ${n} ${n === 1 ? words.one : words.many}${total ? `, ${format(total, base, n > 1)}` : ''}`,
      detail: detail.filter(Boolean).join(' · '),
    };
  });
  if (drafts.length) {
    const one = drafts.length === 1 ? drafts[0] : null, total = drafts.reduce((t, i) => t + toBase(i.amount, i.currency), 0);
    tasks.splice(Math.min(1, tasks.length), 0, one
      ? { key: 'draft-invoices', icon: 'Send', title: `Send ${one.clientName || 'your client'} an invoice for ${format(one.amount, one.currency)}`, detail: [one.number, one.projectName, 'not sent yet'].filter(Boolean).join(' · '), button: 'Open', href: `/m/arInvoices?open=${encodeURIComponent(one.id)}` }
      : { key: 'draft-invoices', icon: 'Send', title: `Send ${drafts.length} invoices, ${format(total, base, true)}`, detail: 'Written but not sent to the client yet', button: 'Review', href: '/my-work?show=draft-invoices' });
  }
  if (late.length) {
    const one = late.length === 1 ? late[0] : null;
    tasks.splice(Math.min(1, tasks.length), 0, one
      ? { key: 'late-invoices', icon: 'Wallet', title: `Remind ${one.clientName || 'your client'} about ${format(one.amount, one.currency)}`, detail: ['Invoice', one.number, '·', lateText(one.daysLate)].join(' '), button: 'Remind', href: `/m/arInvoices?open=${encodeURIComponent(one.id)}&send=1` }
      : { key: 'late-invoices', icon: 'Wallet', title: `Remind clients about ${late.length} late invoices, ${format(late.reduce((t, i) => t + toBase(i.amount, i.currency), 0), base, true)}`, detail: `Oldest is ${lateText(late[0].daysLate)}`, button: 'Review', href: '/my-work?show=late-invoices' });
  }
  return tasks;
}
