/* How each list looks and which quick filters sit above it. The same rules run
 * in the database (viewFilter) and in the browser and portal path (rowInView). */
import { RESOURCE_MAP, type Field, type ResourceDef } from './resources';
import { WORKFLOW_RULE_MAP } from './workflow';
import { isApproval } from './my-work';
import { billOutstanding } from './payables';

/** A record is in a view when any one of these conditions holds. */
type Condition = { statuses: string[]; due?: 'late' | 'notLate' };
export type ListView = { id: string; label: string; short?: string; any: Condition[] };

const v = (id: string, label: string, any: Condition[] | string[], short?: string): ListView =>
  ({ id, label, any: typeof any[0] === 'string' ? [{ statuses: any as string[] }] : any as Condition[], ...(short ? { short } : {}) });
const OWED = ['ISSUED', 'PARTIALLY_PAID'];
const owed = (awaiting: string): ListView[] => [
  v('awaiting', awaiting, [{ statuses: OWED, due: 'notLate' }], 'Unpaid'),
  v('overdue', 'Overdue', [{ statuses: ['OVERDUE'] }, { statuses: OWED, due: 'late' }]),
  v('paid', 'Paid', ['PAID']),
];
const OPEN_ORDER = ['APPROVED', 'PARTIALLY_RECEIVED'];
const OPEN_TASK = ['NOT_STARTED', 'IN_PROGRESS', 'ON_HOLD'];
const VIEWS: Record<string, ListView[]> = {
  arInvoices: owed('Awaiting payment'),
  apBills: owed('To pay'),
  purchaseOrders: [
    v('approve', 'To approve', ['PENDING_APPROVAL']),
    v('coming', 'On the way', [{ statuses: OPEN_ORDER, due: 'notLate' }]),
    v('overdue', 'Overdue', [{ statuses: OPEN_ORDER, due: 'late' }]),
  ],
  projects: [v('active', 'Active', ['ACTIVE', 'ON_HOLD']), v('planned', 'Planned', ['BID', 'PLANNING']), v('closed', 'Closed', ['COMPLETED', 'CLOSED'])],
  employees: [v('active', 'Active', ['ACTIVE']), v('leave', 'On leave', ['ON_LEAVE']), v('left', 'Left', ['TERMINATED'])],
  tasks: [v('open', 'To do', [{ statuses: OPEN_TASK, due: 'notLate' }]), v('overdue', 'Overdue', [{ statuses: OPEN_TASK, due: 'late' }]), v('done', 'Done', ['COMPLETE'])],
  estimates: [v('draft', 'Draft', ['DRAFT', 'INTERNAL_REVIEW']), v('sent', 'Sent', ['SUBMITTED']), v('won', 'Won', ['AWARDED']), v('lost', 'Lost', ['LOST'])],
  timesheets: [v('approve', 'To approve', ['SUBMITTED']), v('approved', 'Approved', ['APPROVED', 'POSTED'])],
};
/** The date a record is late by. */
const DUE: Record<string, string> = { arInvoices: 'dueDate', apBills: 'dueDate', purchaseOrders: 'deliveryDate', tasks: 'plannedEnd' };

export function listViews(resource: string): ListView[] {
  if (VIEWS[resource]) return VIEWS[resource];
  const rule = WORKFLOW_RULE_MAP[resource];
  return rule ? [isApproval(resource) ? v('approve', 'To approve', rule.pending) : v('open', 'Open', rule.pending)] : [];
}
export const listView = (resource: string, id: unknown): ListView | undefined => listViews(resource).find(x => x.id === id);

const status = (row: any) => String(row?.status || '').toUpperCase();
const isDate = (x: unknown): x is string => typeof x === 'string' && x >= '1900';
const meets = (resource: string, row: any, c: Condition, today: string) => {
  if (!c.statuses.includes(status(row))) return false;
  if (!c.due) return true;
  const due = row[DUE[resource]];
  const late = isDate(due) && due < today;
  return c.due === 'late' ? late : !late;
};
export const rowInView = (resource: string, row: any, view: ListView, today: string) => view.any.some(c => meets(resource, row, c, today));

/** The same test as a PostgREST `or` filter. */
export function viewFilter(resource: string, view: ListView, today: string): string {
  const due = `data->>${DUE[resource]}`;
  return view.any.map(c => {
    const parts = [`status.in.(${c.statuses.join(',')})`];
    if (c.due === 'late') parts.push(`${due}.gte.1900`, `${due}.lt.${today}`);
    if (c.due === 'notLate') parts.push(`or(${due}.is.null,${due}.lt.1900,${due}.gte.${today})`);
    return parts.length > 1 ? `and(${parts.join(',')})` : parts[0];
  }).join(',');
}

/** True when the record is past its date and still open. */
export const isLate = (resource: string, row: any, today: string) => {
  const overdue = listView(resource, 'overdue');
  return !!overdue && rowInView(resource, row, overdue, today);
};
/** An issued invoice or bill reads "Overdue" from the day after its due date, before anyone changes its status. */
export const shownStatus = (resource: string, row: any, today: string): string =>
  ['arInvoices', 'apBills'].includes(resource) && isLate(resource, row, today) ? 'OVERDUE' : String(row?.status || '');

/** Lists that end with a total. */
export const hasTotals = (resource: string) => resource === 'arInvoices' || resource === 'apBills';
export const outstandingOf = (row: any) => billOutstanding(row);
export type MoneyTotals = Record<string, { total: number; outstanding: number }>;
export type ListSummary = { all: number; counts: Record<string, number>; totals: Record<string, MoneyTotals> };

/** Counts and totals from rows already limited to what the person may see. */
export function summariseRows(resource: string, rows: any[], today: string): ListSummary {
  const views = listViews(resource);
  const out: ListSummary = { all: rows.length, counts: Object.fromEntries(views.map(x => [x.id, 0])), totals: {} };
  for (const row of rows) {
    const ids = views.filter(x => rowInView(resource, row, x, today)).map(x => x.id);
    for (const id of ids) out.counts[id]++;
    // A cancelled document is listed but is not part of any total.
    if (!hasTotals(resource) || status(row) === 'VOID') continue;
    const currency = String(row.currency || 'USD').toUpperCase();
    for (const id of ['all', ...ids]) {
      const t = (out.totals[id] ||= {}), sum = (t[currency] ||= { total: 0, outstanding: 0 });
      sum.total = Math.round((sum.total + (Number(row.total) || 0)) * 100) / 100;
      sum.outstanding = Math.round((sum.outstanding + outstandingOf(row)) * 100) / 100;
    }
  }
  return out;
}

export type ListColumn = { key: string; second?: string; label?: string };
const c = (key: string, label?: string, second?: string): ListColumn => ({ key, ...(label ? { label } : {}), ...(second ? { second } : {}) });
const STATUS = c('status', 'Status');
const COLUMNS: Record<string, ListColumn[]> = {
  arInvoices: [c('clientId', 'Client and job', 'projectId'), c('dueDate', 'Due'), c('total', 'Total'), c('outstanding', 'Outstanding'), STATUS],
  apBills: [c('vendorId', 'Supplier and job', 'projectId'), c('dueDate', 'Due'), c('total', 'Total'), c('outstanding', 'Outstanding'), STATUS],
  purchaseOrders: [c('vendorId', 'Supplier and job', 'projectId'), c('deliveryDate', 'Delivery'), c('amount', 'Order value'), STATUS],
  payments: [c('direction', 'In or out'), c('paymentDate', 'Date'), c('method', 'Method'), c('amount', 'Amount'), STATUS],
  estimates: [c('clientId', 'Client'), c('submittedDate', 'Date'), c('total', 'Total'), STATUS],
  projects: [c('clientId', 'Client and location', 'location'), c('endDate', 'Completion'), c('contractValue', 'Contract value'), c('progress', 'Work done'), STATUS],
  clients: [c('phone', 'Contact', 'email'), c('city', 'Town'), c('type', 'Type'), c('walletBalance', 'Wallet'), STATUS],
  employees: [c('jobTitle', 'Role', 'department'), c('phone', 'Phone'), c('employmentType', 'Employment'), c('startDate', 'Started'), STATUS],
  timesheets: [c('employeeId', 'Person and job', 'projectId'), c('weekStart', 'Week starting'), c('totalHours', 'Hours'), STATUS],
  tasks: [c('projectId', 'Job'), c('assignedTo', 'Assigned to'), c('plannedEnd', 'Finish'), c('progress', 'Work done'), STATUS],
  dailyLogs: [c('projectId', 'Job'), c('date', 'Date'), c('manpower', 'People on site'), STATUS],
  budgets: [c('projectId', 'Job'), c('category', 'Category'), c('originalBudget', 'Budget'), c('actualToDate', 'Cost to date'), STATUS],
};
/** Papers are known by their number, everything else by its name. */
const NUMBER_FIRST = new Set(['arInvoices', 'apBills', 'purchaseOrders', 'payments', 'estimates', 'paymentApps', 'goodsReceipts', 'requisitions']);
export const numberFirst = (resource: string) => NUMBER_FIRST.has(resource);

/** Columns after the first one. Only fields this person and company can see are used. */
export function listColumns(def: ResourceDef, fields: Field[], standard: string[], options: { hideJob?: boolean; extra?: string[] } = {}): ListColumn[] {
  const seen = (key?: string) => !!key && !(options.hideJob && key === 'projectId')
    && (key === 'status' ? !!def.statusOptions : key === 'outstanding' && def.id === 'arInvoices' ? fields.some(f => f.key === 'total') : fields.some(f => f.key === key));
  const chosen = COLUMNS[def.id] || standard.filter(k => k !== 'number' && k !== def.titleKey).slice(0, 5).map(k => c(k));
  const out: ListColumn[] = [];
  for (const col of chosen) {
    // When the first line is switched off, the second takes its place.
    const key = seen(col.key) ? col.key : seen(col.second) ? col.second! : null;
    if (!key) continue;
    const both = key === col.key && seen(col.second);
    out.push({ key, ...(both ? { second: col.second } : {}), ...(col.label && (both || !col.second) ? { label: col.label } : {}) });
  }
  if (!COLUMNS[def.id] && def.statusOptions && !out.some(x => x.key === 'status')) out.push({ key: 'status' });
  for (const key of options.extra || []) if (seen(key) && !out.some(x => x.key === key || x.second === key)) out.splice(Math.max(0, out.findIndex(x => x.key === 'status')), 0, { key });
  return out;
}
/** Every column a person may add to a list. */
export const columnChoices = (def: ResourceDef, fields: Field[]) =>
  fields.filter(f => !f.hidden && f.type !== 'items' && f.type !== 'textarea' && ![def.titleKey, 'status'].includes(f.key));
export const columnLabel = (def: ResourceDef, col: ListColumn) => col.label || (col.key === 'outstanding' ? 'Outstanding' : def.fields.find(f => f.key === col.key)?.label || col.key);
export const firstColumnLabel = (resource: string) => (resource === 'payments' ? 'Payment' : RESOURCE_MAP[resource]?.singular || 'Record');
