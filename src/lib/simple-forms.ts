import type { Field } from './resources';

/* Which fields a form asks for first. Everything else stays one click away
 * under "More details", so nothing a larger company records is lost. */
type Group = { label: string; keys: readonly string[] };
type FormLayout = {
  /** Asked first, in this order. */
  first: readonly string[];
  /** Headings inside "More details". Fields not named here come last. */
  groups?: readonly Group[];
  /** Fields named beside "More details", so people know what is inside. */
  peek?: readonly string[];
  /** Wording for this form only. Reports, documents and lists keep the field's own label. */
  labels?: Record<string, string>;
  hints?: Record<string, string>;
  note?: string;
};

export const FORM_LAYOUTS: Record<string, FormLayout> = {
  projects: {
    first: ['name', 'clientId', 'location', 'contractValue', 'startDate', 'endDate'],
    peek: ['budget', 'manager', 'scope'],
    labels: { location: 'Location' },
    note: 'Only the job name is required. Add the rest at any time.',
  },
  clients: {
    first: ['name', 'phone', 'email', 'city'],
    peek: ['address', 'paymentTerms', 'creditLimit'],
    labels: { name: 'Client name', phone: 'Phone', email: 'Email', city: 'Town' },
    note: 'Only the name is required.',
  },
  arInvoices: {
    first: ['projectId', 'name', 'items', 'dueDate'],
    peek: ['clientId', 'invoiceDate', 'currency'],
    labels: { items: 'Line items', dueDate: 'Payment due' },
    note: 'Saved as a draft. You check it before it goes out.',
  },
  apBills: {
    first: ['vendorId', 'projectId', 'section', 'vendorInvoiceNo', 'total', 'dueDate'],
    peek: ['billDate', 'items', 'purchaseOrderId', 'currency'],
    labels: { vendorInvoiceNo: 'Bill number', items: 'Line items', supplierName: 'Supplier name' },
    hints: { supplierName: 'For a supplier you do not keep in your supplier list.' },
    note: 'Saved as a draft. Issue it when you have checked it.',
  },
  purchaseOrders: {
    first: ['projectId', 'section', 'vendorId', 'name', 'items', 'deliveryDate'],
    peek: ['orderDate', 'requisitionId', 'currency'],
    labels: { items: 'Line items', deliveryDate: 'Delivery needed by' },
    note: 'Saved as a draft. Send it for approval when it is ready.',
  },
  payments: {
    first: ['direction', 'apBillId', 'clientId', 'amount', 'paymentDate', 'method'],
    peek: ['projectId', 'vendorId', 'bankAccount', 'status'],
    labels: { direction: 'In or out', paymentDate: 'Payment date', method: 'Payment method' },
  },
  employees: {
    first: ['name', 'jobTitle', 'phone', 'startDate', 'payBasis', 'basicSalary'],
    labels: { phone: 'Phone' },
    groups: [
      { label: 'Contract', keys: ['employmentType', 'currency', 'grade', 'contractExpiry', 'status'] },
      { label: 'Team and skills', keys: ['department', 'trade', 'reportsTo', 'employeeNo'] },
      { label: 'Personal', keys: ['email', 'nationalId', 'emergencyContact'] },
    ],
    note: 'Only the name is required. Add the rest at any time.',
  },
  payRuns: {
    first: ['name', 'periodStart', 'periodEnd', 'currency', 'items'],
    peek: ['paymentDate', 'grossPay', 'deductions', 'netPay'],
    note: 'Enter the period first, then list each person. The totals add up by themselves.',
  },
  timesheets: {
    first: ['employeeId', 'projectId', 'section', 'weekStart', 'regularHours', 'overtimeHours'],
    peek: ['labourCost', 'weekEnd', 'notes', 'status'],
    labels: { employeeId: 'Person' },
  },
  tasks: {
    first: ['name', 'projectId', 'assignedTo', 'plannedEnd'],
    peek: ['plannedStart', 'priority', 'progress'],
    labels: { name: 'Task', plannedEnd: 'Finish date' },
    hints: { plannedEnd: '' },
  },
  dailyLogs: {
    first: ['projectId', 'date', 'manpower', 'workDone', 'delays'],
    peek: ['weather', 'plantCount', 'visitors'],
    labels: { manpower: 'People on site', workDone: 'Work done', delays: 'Delays' },
  },
};

// Forms without a layout keep their order. Only these known extras move.
const SECONDARY: Record<string, readonly string[]> = {
  contacts: ['jobTitle', 'mobile', 'category'],
  leads: ['probability', 'owner', 'source'],
  vendors: ['registrationNo', 'paymentTerms', 'complianceExpiry', 'rating', 'tags'],
  expenses: ['workOrderId'],
};

const readable = (iso: unknown) => {
  const d = new Date(`${String(iso || '').slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.valueOf()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
};
const text = (v: unknown) => String(v ?? '').trim();
/** Titles Myla writes when a person leaves them blank. */
const AUTO_NAME: Record<string, (v: Record<string, any>) => string> = {
  apBills: v => text(v.vendorInvoiceNo) ? `Bill ${text(v.vendorInvoiceNo)}` : `Supplier bill${readable(v.billDate) ? `, ${readable(v.billDate)}` : ''}`,
  payments: v => `${v.direction === 'RECEIPT' ? 'Payment received' : 'Payment made'}${readable(v.paymentDate) ? `, ${readable(v.paymentDate)}` : ''}`,
  timesheets: v => readable(v.weekStart) ? `Week starting ${readable(v.weekStart)}` : 'Time sheet',
  dailyLogs: v => readable(v.date) ? `Work report, ${readable(v.date)}` : 'Work report',
};
export const isAutoNamed = (resource: string, key: string) => key === 'name' && !!AUTO_NAME[resource];

/** Fills in what the short form does not ask for. A typed value is never replaced. */
export function completeShortForm(resource: string, values: Record<string, any>): Record<string, any> {
  const out = { ...values };
  if (AUTO_NAME[resource] && !text(out.name)) out.name = AUTO_NAME[resource](out);
  if (resource === 'timesheets' && /^\d{4}-\d{2}-\d{2}$/.test(text(out.weekStart)) && !text(out.weekEnd)) {
    const end = new Date(`${out.weekStart}T00:00:00Z`); end.setUTCDate(end.getUTCDate() + 6);
    out.weekEnd = end.toISOString().slice(0, 10);
  }
  // A blank line left at the bottom is not an item.
  if (Array.isArray(out.items)) out.items = out.items.filter((l: any) => typeof l !== 'object' || !l || text(l.description) || text(l.detail) || Number(l.unitPrice) || Number(l.total));
  return out;
}

/** Dates a new record almost always starts with. `day(n)` is n days from today. */
export function newRecordDefaults(resource: string, day: (offset?: number) => string): Record<string, unknown> {
  const today = day();
  switch (resource) {
    case 'arInvoices': return { invoiceDate: today, dueDate: day(30) };
    case 'apBills': return { billDate: today };
    case 'purchaseOrders': return { orderDate: today };
    case 'payments': return { paymentDate: today };
    case 'dailyLogs': return { date: today };
    case 'timesheets': return { weekStart: day(-((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7)) };
    default: return {};
  }
}

export type FormSplit = { main: Field[]; more: Field[]; groups: { label: string; fields: Field[] }[] };
export function splitFormFields(resource: string, fields: Field[], values: Record<string, any> = {}): FormSplit {
  const editable = fields.filter(f => !f.readOnly);
  const layout = FORM_LAYOUTS[resource];
  if (!layout) {
    const secondary = new Set(SECONDARY[resource] || []);
    const more = editable.filter(f => !f.required && secondary.has(f.key));
    return { main: editable.filter(f => !more.includes(f)), more, groups: more.length ? [{ label: '', fields: more }] : [] };
  }
  const has = (key: string) => editable.some(f => f.key === key);
  let first = [...layout.first];
  // Without a supplier list to choose from, the name is typed instead.
  if (resource === 'apBills' && !has('vendorId')) first = ['supplierName', ...first];
  if (resource === 'payments') {
    // Money out is matched to a bill, money in to a client.
    first = first.filter(k => k !== (values.direction === 'RECEIPT' ? 'apBillId' : 'clientId'));
    if (values.direction !== 'RECEIPT' && !has('apBillId')) first.splice(1, 0, 'vendorId');
  }
  const main = first.map(key => editable.find(f => f.key === key)).filter((f): f is Field => !!f);
  for (const f of editable) if (f.required && !main.includes(f) && !isAutoNamed(resource, f.key)) main.push(f);
  const more = editable.filter(f => !main.includes(f));
  const named = (layout.groups || []).map(g => ({ label: g.label, fields: g.keys.map(k => more.find(f => f.key === k)).filter((f): f is Field => !!f) }));
  const rest = more.filter(f => !named.some(g => g.fields.includes(f)));
  if (rest.length) named.push({ label: named.length ? 'Other' : '', fields: rest });
  return { main, more, groups: named.filter(g => g.fields.length) };
}

/** The field with the wording this form uses. */
export function formField(resource: string, f: Field): Field {
  const layout = FORM_LAYOUTS[resource];
  const label = layout?.labels?.[f.key], hint = layout?.hints?.[f.key];
  return label === undefined && hint === undefined ? f : { ...f, ...(label ? { label } : {}), ...(hint !== undefined ? { hint: hint || undefined } : {}) };
}

/** What is under "More details", in a few words. Only names fields this company uses. */
export function moreSummary(resource: string, split: FormSplit): string {
  const groups = split.groups.filter(g => g.label && g.label !== 'Other').map(g => g.label);
  const names = groups.length ? groups : (FORM_LAYOUTS[resource]?.peek || []).map(k => split.more.find(f => f.key === k)).filter((f): f is Field => !!f).map(f => formField(resource, f).label);
  if (!names.length) return 'Optional';
  return names.map((n, i) => i ? n[0].toLowerCase() + n.slice(1) : n).join(', ');
}
