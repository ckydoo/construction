import { isTaxField } from './tax-settings';
/* Shared rules for proper financial documents: line items, document titles,
 * fallback rows for older records and totals calculated from entered items. */
import { RESOURCE_MAP, type ResourceDef } from './resources';
import type { CompanyProfile } from './company';
import { quotePrice, round2 } from './quote-pricing';

export type LineCategory = 'labour' | 'materials' | 'plant' | 'subcontract' | 'overheads';
export const LINE_CATEGORIES: {
  id: LineCategory; label: string; recordKey: string; hint: string;
}[] = [
  { id:'labour', label:'Labour', recordKey:'labourCost', hint:'Site crew, supervision and install time' },
  { id:'materials', label:'Materials', recordKey:'materialCost', hint:'Cement, steel, finishes, consumables' },
  { id:'plant', label:'Plant & equipment', recordKey:'plantCost', hint:'Machines, scaffolding, transport' },
  { id:'subcontract', label:'Subcontractors', recordKey:'subcontractCost', hint:'Specialist packages and hired teams' },
  { id:'overheads', label:'Overheads', recordKey:'overheads', hint:'Site running costs, permits and support' },
];

export type DocLine = {
  description: string;
  detail: string;
  qty: number;
  /** Measurement unit for the quantity (m3, kg, tonne, bag, lump sum…). Free text, kept separate from the rate. */
  unit?: string;
  unitPrice: number;
  total: number;
  /** Optional pricing bucket used by Quote Studio and cost roll-ups. */
  category?: LineCategory;
  /** Delivery notes only: the stock item this line is added to. */
  stockItemId?: string;
  /** The part of the job this line belongs to, such as Foundations. The same
   *  name carries through the quotation, contract, budget, claims and costs. */
  section?: string;
  /** The item reference in a client's BOQ, such as A or 2.1.3. */
  itemNo?: string;
  /** A sum set by the client. It carries no markup. */
  provisional?: boolean;
  /** How the unit cost is made up. The builder's own working, never shown to a client. */
  buildUp?: BuildUp;
  /** Quotations: where the line sits in the imported Excel file, as "sheet number:row".
   *  Claims: what the line is for, such as a contract line, a variation or the retention. */
  source?: string;
  /** Wages: what is taken off this person's gross pay. */
  deduction?: number;
};
export type BuildUp = { materials?: number; labour?: number; plant?: number; subcontract?: number };

type FinancialDocConfig = {
  title: string;
  shortTitle: string;
  numberLabel: string;
  partyKey: string;
  partyLabel: string;
  dateKey?: string;
  amountKey?: string;
  netKey?: string;
  vatKey?: string;
  paidKey?: string;
  markupKey?: string;
  showDeposit?: boolean;
  showPaid?: boolean;
  showBank?: boolean;
  showWarranty?: boolean;
  fallbackKeys: string[];
};

const C = (cfg: Partial<FinancialDocConfig> & Pick<FinancialDocConfig, 'title' | 'shortTitle' | 'numberLabel' | 'partyKey' | 'partyLabel'>): FinancialDocConfig => ({
  showBank: true, showWarranty: true, fallbackKeys: [], ...cfg,
});

export const FINANCIAL_DOCUMENT_CONFIG: Record<string, FinancialDocConfig> = {
  estimates: C({ title: 'QUOTATION', shortTitle: 'Quotation', numberLabel: 'Quotation no.', partyKey: 'clientId', partyLabel: 'Client', dateKey: 'submittedDate', amountKey: 'total', markupKey: 'markup', showDeposit: true, fallbackKeys: ['labourCost', 'materialCost', 'plantCost', 'subcontractCost', 'overheads'] }),
  bids: C({ title: 'TENDER SUBMISSION', shortTitle: 'Tender', numberLabel: 'Tender no.', partyKey: 'clientId', partyLabel: 'Client', dateKey: 'closingDate', amountKey: 'bidValue', fallbackKeys: ['bidValue', 'bidBond'] }),
  contracts: C({ title: 'CONTRACT SUMMARY', shortTitle: 'Contract', numberLabel: 'Contract no.', partyKey: 'clientId', partyLabel: 'Client', dateKey: 'signedDate', amountKey: 'value', fallbackKeys: ['value'] }),
  changeOrders: C({ title: 'VARIATION ORDER', shortTitle: 'Variation', numberLabel: 'Variation no.', partyKey: 'clientId', partyLabel: 'Client', dateKey: 'submittedDate', showBank: false, amountKey: 'amount', fallbackKeys: ['amount'] }),
  requisitions: C({ title: 'MATERIAL REQUISITION', shortTitle: 'Requisition', numberLabel: 'Requisition no.', partyKey: 'requestedBy', partyLabel: 'Requested by', dateKey: 'requiredDate', amountKey: 'estimatedValue', fallbackKeys: ['estimatedValue'] }),
  purchaseOrders: C({ title: 'PURCHASE ORDER', shortTitle: 'Purchase order', numberLabel: 'Order no.', partyKey: 'vendorId', partyLabel: 'Supplier', dateKey: 'orderDate', amountKey: 'amount', fallbackKeys: ['amount'] }),
  goodsReceipts: C({ title: 'DELIVERY NOTE', shortTitle: 'Delivery note', numberLabel: 'Delivery no.', partyKey: 'vendorId', partyLabel: 'Supplier', dateKey: 'receivedDate', fallbackKeys: [] }),
  budgets: C({ title: 'BUDGET STATEMENT', shortTitle: 'Budget', numberLabel: 'Budget no.', partyKey: 'accountId', partyLabel: 'Cost code', amountKey: 'originalBudget', fallbackKeys: ['originalBudget', 'approvedVariations', 'committed', 'actualToDate', 'forecastToComplete'] }),
  journals: C({ title: 'JOURNAL VOUCHER', shortTitle: 'Journal', numberLabel: 'Journal no.', partyKey: 'accountId', partyLabel: 'Account', dateKey: 'date', amountKey: 'debit', fallbackKeys: ['debit', 'credit'] }),
  expenses: C({ title: 'EXPENSE CLAIM', shortTitle: 'Expense claim', numberLabel: 'Claim no.', partyKey: 'employeeId', partyLabel: 'Staff member', dateKey: 'expenseDate', amountKey: 'amount', fallbackKeys: ['amount'] }),
  payRuns: C({ showBank: false, showWarranty: false, title: 'PAYROLL SUMMARY', shortTitle: 'Payroll', numberLabel: 'Payroll no.', partyKey: 'preparedBy', partyLabel: 'Prepared by', dateKey: 'periodStart', amountKey: 'grossPay', fallbackKeys: ['grossPay', 'deductions', 'netPay'] }),
  accounts: C({ title: 'ACCOUNT STATEMENT', shortTitle: 'Account', numberLabel: 'Account no.', partyKey: 'parent', partyLabel: 'Parent account', amountKey: 'balance', showWarranty: false, fallbackKeys: ['openingBalance', 'balance'] }),
  arInvoices: C({ title: 'TAX INVOICE', shortTitle: 'Tax invoice', numberLabel: 'Invoice no.', partyKey: 'clientId', partyLabel: 'Client', dateKey: 'invoiceDate', amountKey: 'total', netKey: 'amount', vatKey: 'vatAmount', paidKey: 'amountPaid', showPaid: true, fallbackKeys: ['amount', 'vatAmount'] }),
  paymentApps: C({ title: 'INTERIM PAYMENT CERTIFICATE', shortTitle: 'Payment certificate', numberLabel: 'Certificate no.', partyKey: 'clientId', partyLabel: 'Client', dateKey: 'periodEnd', amountKey: 'netCertified', vatKey: 'vatAmount', showPaid: false, fallbackKeys: ['workValue', 'variationsValue', 'previousCertified', 'grossCertified', 'retentionHeld', 'advanceRecoupment', 'netCertified', 'vatAmount'] }),
  apBills: C({ title: 'SUPPLIER BILL', shortTitle: 'Supplier bill', numberLabel: 'Bill no.', partyKey: 'vendorId', partyLabel: 'Supplier', dateKey: 'billDate', amountKey: 'total', netKey: 'amount', vatKey: 'vatAmount', paidKey: 'amountPaid', showPaid: true, fallbackKeys: ['amount', 'vatAmount'] }),
  payments: C({ title: 'PAYMENT / RECEIPT', shortTitle: 'Receipt', numberLabel: 'Receipt no.', partyKey: 'clientId', partyLabel: 'Client', dateKey: 'paymentDate', amountKey: 'amount', showPaid: false, fallbackKeys: ['amount'] }),
};

export const FINANCIAL_DOCUMENT_IDS = Object.keys(FINANCIAL_DOCUMENT_CONFIG);
export function isFinancialDocument(resourceId: string): boolean {
  return !!FINANCIAL_DOCUMENT_CONFIG[resourceId];
}
export function financialDocConfig(resourceId: string, showTax = true): FinancialDocConfig {
  if (!showTax && resourceId === 'arInvoices') return { ...FINANCIAL_DOCUMENT_CONFIG.arInvoices, title: 'INVOICE', shortTitle: 'Invoice' };
  return FINANCIAL_DOCUMENT_CONFIG[resourceId] || C({
    title: 'FINANCIAL DOCUMENT', shortTitle: 'Document', numberLabel: 'Document no.',
    partyKey: 'clientId', partyLabel: 'Client', amountKey: RESOURCE_MAP[resourceId]?.amountKey,
  });
}

const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const s = (v: unknown, max = 500) => String(v ?? '').replace(/\r/g, '').trim().slice(0, max);
/** Lines a claim takes off the work done. Only these, the work itself and work taken out by a variation ("omit") may be below zero. */
export const DEDUCTIONS = ['retention', 'deposit', 'earlier'];
const LINE_SOURCE = /^(\d+:\d+|work(:\d+)?|var:[\w-]{1,50}|retention|deposit|earlier|omit)$/;
export const mayBeNegative = (source: unknown) => typeof source === 'string' && !/^\d/.test(source) && LINE_SOURCE.test(source);
const normaliseLine = (raw: any): DocLine | null => {
  if (typeof raw === 'string') {
    const description = s(raw);
    return description ? { description, detail: '', qty: 1, unitPrice: 0, total: 0 } : null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const description = s(raw.description ?? raw.name ?? raw.item ?? raw.title);
  const detail = s(raw.detail ?? raw.notes ?? raw.note ?? raw.specification);
  const qty = n(raw.qty ?? raw.quantity ?? 1);
  const unitPrice = n(raw.unitPrice ?? raw.rate ?? raw.price ?? 0);
  const total = n(raw.total ?? raw.amount ?? qty * unitPrice);
  if (!description && !detail && !unitPrice && !total) return null;
  const rawCategory = raw && typeof raw === 'object' && raw.category != null ? String(raw.category) : '';
  const category = LINE_CATEGORIES.some(c => c.id === rawCategory) ? rawCategory as LineCategory : undefined;
  const unit = raw && typeof raw === 'object' && raw.unit != null ? s(raw.unit, 20) : '';
  const stockItemId = s(raw.stockItemId, 100);
  const section = s(raw.section, 120), itemNo = s(raw.itemNo, 30), source = s(raw.source, 60);
  const parts = raw.buildUp && typeof raw.buildUp === 'object' ? (['materials', 'labour', 'plant', 'subcontract'] as const)
    .map(k => [k, Math.max(0, n(raw.buildUp[k]))] as const).filter(([, v]) => v > 0) : [];
  return { description: description || 'Item', detail, qty, ...(unit ? { unit } : {}), unitPrice, total, ...(category ? { category } : {}), ...(stockItemId ? { stockItemId } : {}),
    ...(section ? { section } : {}), ...(itemNo ? { itemNo } : {}), ...(raw.provisional === true ? { provisional: true } : {}),
    ...(parts.length ? { buildUp: Object.fromEntries(parts) } : {}), ...(LINE_SOURCE.test(source) ? { source } : {}),
    ...(raw.deduction !== undefined && raw.deduction !== null ? { deduction: round2(Math.max(0, n(raw.deduction))) } : {}) };
};

/** The most lines one record can hold. Saving more is refused with a message
 *  (field-validation.ts); lines are never dropped to fit. */
export const MAX_ITEM_LINES = 2000;

export function normaliseLines(raw: any): DocLine[] {
  let list: any[];
  if (Array.isArray(raw)) list = raw;
  else if (typeof raw === 'string' && raw.trim()) {
    const value = raw.trim();
    if (value.startsWith('[')) {
      try { const parsed = JSON.parse(value); list = Array.isArray(parsed) ? parsed : [value]; }
      catch { list = value.split(/\r?\n/).map(s => s.trim()).filter(Boolean); }
    } else {
      // Legacy textarea: one item per line, or a single free-text description.
      const parts = value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      list = parts.length > 1 ? parts : [value];
    }
  } else list = [];
  return list.map(normaliseLine).filter((x): x is DocLine => !!x);
}
export function editableLines(raw: any): DocLine[] {
  const source: any[] = Array.isArray(raw) ? raw : normaliseLines(raw);
  return source.map((x) => normaliseLine(x) || {
    description: '', detail: '', qty: 1, unitPrice: 0, total: 0,
  });
}
export function lineSubtotal(lines: DocLine[]): number {
  return lines.reduce((sum, l) => sum + l.total, 0);
}
function labelFor(def: ResourceDef, key: string): string {
  return def.fields.find(f => f.key === key)?.label || key.replace(/([A-Z])/g, ' $1');
}
function notesFor(row: any, def: ResourceDef): string {
  for (const key of ['scope', 'notes', 'justification', 'description', 'narration', 'discrepancies']) {
    const v = row?.[key];
    if (v && typeof v === 'string') return s(v, 600);
  }
  return s(row?.name, 300);
}

/** Explicit itemised lines when present; otherwise a clean breakdown from the
 *  legacy currency fields, so all records created before this release still print. */
export function documentLines(row: any, def: ResourceDef, showTax = true): DocLine[] {
  const explicit = normaliseLines(row?.items ?? row?.lineItems);
  if (explicit.length) return explicit;
  const cfg = financialDocConfig(def.id);
  const lines: DocLine[] = [];
  for (const key of cfg.fallbackKeys) {
    if (!showTax && isTaxField(key)) continue;
    const value = n(row?.[key]);
    if (!value) continue;
    lines.push({ description: labelFor(def, key), detail: '', qty: 1, unitPrice: value, total: value });
  }
  if (!lines.length) {
    const amount = n(row?.[cfg.amountKey || def.amountKey || '']);
    lines.push({
      description: s(row?.name || row?.title || def.singular, 300),
      detail: notesFor(row, def), qty: 1, unitPrice: amount, total: amount,
    });
  }
  return lines;
}

export type FinancialTotals = {
  currency: string;
  subtotal: number;
  tax: number;
  total: number;
  paid: number;
  balance: number;
  deposit: number;
  depositPct: number;
  depositBalance: number;
  explicitItems: boolean;
};

export function financialTotals(row: any, def: ResourceDef, lines: DocLine[], company: CompanyProfile): FinancialTotals {
  const cfg = financialDocConfig(def.id);
  const explicitItems = normaliseLines(row?.items ?? row?.lineItems).length > 0;
  const lineSum = lineSubtotal(lines);
  const net = cfg.netKey ? n(row?.[cfg.netKey]) : 0;
  const subtotal = explicitItems ? lineSum : (net || n(row?.[cfg.amountKey || def.amountKey || '']) || lineSum);
  const tax = cfg.vatKey ? n(row?.[cfg.vatKey]) : 0;
  const paid = cfg.paidKey ? n(row?.[cfg.paidKey]) : 0;
  const total = n(row?.[cfg.amountKey || def.amountKey || '']) || subtotal + tax;
  // A quotation can agree its own deposit; older ones use the company's.
  const agreed = def.id === 'estimates' && row?.depositPct != null && row.depositPct !== '';
  const depositPct = cfg.showDeposit ? Math.max(0, agreed ? n(row.depositPct) : company.depositPct) : 0;
  const deposit = round2(total * depositPct / 100);
  return {
    currency: s(row?.currency || 'USD', 8).toUpperCase() || 'USD',
    subtotal, tax, total, paid,
    balance: Math.max(0, total - paid),
    deposit, depositPct,
    depositBalance: Math.max(0, total - deposit),
    explicitItems,
  };
}

/** Patch record fields when the user edits itemised lines. Existing records
 *  without lines keep their stored totals until their lines are edited. */
export function financialTotalsPatch(resourceId: string, current: Record<string, any>, lines: DocLine[]): Record<string, any> {
  const cfg = financialDocConfig(resourceId);
  const subtotal = round2(lineSubtotal(lines));
  if (!lines.length) return {};
  const patch: Record<string, any> = {};
  if (cfg.netKey) patch[cfg.netKey] = subtotal;
  if (resourceId === 'estimates') {
    patch.total = quotePrice(lines, current.markup, current.contingencyPct).total;
  } else if (resourceId === 'purchaseOrders') {
    // An order keeps one figure, "Order value". Lines without prices leave a typed value alone.
    if (subtotal) patch.amount = round2(subtotal * (1 + n(current.vatPct ?? 0) / 100));
  } else if (resourceId === 'arInvoices' || resourceId === 'apBills') {
    const vatPct = n(current.vatPct ?? 0);
    const vat = round2(subtotal * vatPct / 100);
    if (cfg.vatKey) patch[cfg.vatKey] = vat;
    patch.total = round2(subtotal + vat);
  } else if (cfg.amountKey) {
    patch[cfg.amountKey] = subtotal;
    // Pay listed per person adds up to the period's figures.
    if (resourceId === 'payRuns' && lines.some(l => l.deduction !== undefined)) {
      patch.deductions = round2(lines.reduce((t, l) => t + n(l.deduction), 0)); patch.headcount = lines.length;
    }
  }
  return patch;
}

/** Orders saved before their value was worked out from the lines have none stored. */
export function withOrderValue<T extends Record<string, any>>(resourceId: string, row: T): T {
  if (resourceId !== 'purchaseOrders' || (row.amount !== null && row.amount !== undefined && row.amount !== '')) return row;
  return { ...row, ...financialTotalsPatch(resourceId, row, normaliseLines(row.items)) };
}

/** Net pay is what is left after deductions. `changed` is what this save sets: a net pay typed
 * by hand is kept, unless the gross pay or the deductions change under it. */
export function withNetPay<T extends Record<string, any>>(resourceId: string, row: T, changed: Record<string, any> = row): T {
  const blank = (v: unknown) => v === null || v === undefined || v === '';
  if (resourceId !== 'payRuns' || blank(row.grossPay)) return row;
  const stale = blank(changed.netPay) && (!blank(changed.grossPay) || 'deductions' in changed || Array.isArray(changed.items) && changed.items.length > 0);
  return blank(row.netPay) || stale ? { ...row, netPay: round2(n(row.grossPay) - n(row.deductions)) } : row;
}

/** A supplier bill typed with only a net amount would owe nothing and cost the job nothing. */
export function withBillTotal<T extends Record<string, any>>(resourceId: string, row: T): T {
  const blank = row.total === null || row.total === undefined || row.total === '';
  if (resourceId !== 'apBills' || !blank || !(Number(row.amount) > 0)) return row;
  return { ...row, total: round2(Number(row.amount) + n(row.vatAmount)) };
}
