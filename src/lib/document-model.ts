/* What a client document says: the figures, names and wording of a quotation,
 * invoice or other record. The PDF, the preview and the phone view all read
 * this, so they cannot disagree. How it is drawn is in document-layout.ts. */
import { recordInvariantErrors } from '@/lib/record-invariants';
import { statusLabel } from '@/lib/labels';
import { documentIntro, documentPaymentTerms } from '@/lib/document-wording';
import { clientQuoteLines, QUOTE_INTERNAL_FIELDS } from '@/lib/client-pricing';
import { clientPriceView, documentRows, type ClientPriceView, type DocumentRow } from '@/lib/quote-pricing';
import { taxEnabled } from '@/lib/tax-settings';
import { portalDef } from '@/lib/portal';
import type { AuthCtx } from '@/lib/auth';
import { getResource } from '@/lib/resources';
import { getRecord } from '@/lib/records';
import { buildScope } from '@/lib/access';
import { date } from '@/lib/format';
import { normaliseCurrencyConfig, toBase, hasRate } from '@/lib/currency';
import { normaliseCompanyProfile, companyInitials, type CompanyProfile } from '@/lib/company';
import { FINANCIAL_DOCUMENT_CONFIG, financialDocConfig, documentLines, financialTotals } from '@/lib/financial';
import { withPayDetail } from '@/lib/payslip';
import { visibleFields, resourceFullyEnabled } from '@/lib/module-visibility';

export type DocumentFact = { label: string; value: string; note?: string; strong?: boolean };
export type DocumentModel = {
  /** Wages have people and gross pay, not work with quantities. This is the heading of the first column. */ pay?: string;
  kind: string; number: string; heading: string; intro: string;
  /** Printed beside the number when the document is not one a client should act on, such as a draft. */
  mark: string;
  company: CompanyProfile; companyLines: string[]; initials: string;
  facts: DocumentFact[]; more: DocumentFact[];
  currency: string; symbol: string; rows: DocumentRow[]; view: ClientPriceView;
  totals: { label: string; value: string; kind: 'line' | 'total' | 'after' }[]; reporting: string;
  total: number; balance: number; paid: number; deposit: number; depositPct: number;
  terms: { label: string; text: string }[];
  signatures: { title: string; name: string }[]; footerNote: string;
  row: any; party: any; partyName: string; shortTitle: string; prefix: string;
};
export type DocumentProblem = { status: 404 | 422; error: string; errors?: Record<string, string> };

/** Amounts on a document always show the cents, so the columns line up. */
export const amount = (v: number) => (Object.is(v, -0) ? 0 : v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Unit rates may need more than two decimals for quantity × rate to match. */
export const rate = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
export const quantity = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });
export function currencySymbol(currency: string): string {
  try { return new Intl.NumberFormat('en-ZW', { style: 'currency', currency }).formatToParts(0).find(p => p.type === 'currency')?.value || currency; }
  catch { return currency; }
}
export const withSymbol = (symbol: string, v: number) => `${v < 0 ? '-' : ''}${symbol}${/^[A-Z]{3}$/.test(symbol) ? ' ' : ''}${amount(Math.abs(v))}`;
const sentence = (v: string) => v.charAt(0).toUpperCase() + v.slice(1).toLowerCase();

const TERM = /^(not included|excluded|excludes|exclusions|included|includes|inclusions)\b\s*(:?)\s*(.*)$/i;
/** Splits what a builder typed about the scope into the rows a client looks for. */
export function scopeTerms(text: string, other: string): { label: string; text: string }[] {
  const out: { label: string; text: string }[] = [];
  let list = '';
  const add = (label: string, line: string) => {
    const last = out[out.length - 1];
    if (last?.label === label) last.text = last.text ? `${last.text}\n${line}` : line; else out.push({ label, text: line });
  };
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) { list = ''; continue; }
    const m = TERM.exec(line);
    if (m) {
      const label = /^(not|ex)/i.test(m[1]) ? 'Not included' : 'Included';
      const rest = m[2] ? m[3] : line;
      list = m[2] && !rest ? label : '';
      if (rest) add(label, rest.charAt(0).toUpperCase() + rest.slice(1));
    } else add(list || other, line);
  }
  return out;
}

export async function loadDocument(a: AuthCtx, resource: string, id: string): Promise<{ problem: DocumentProblem; doc?: undefined } | { doc: DocumentModel; problem?: undefined }> {
  const found = getResource(resource);
  if (!found) return { problem: { status: 404, error: 'Unknown or disabled resource' } };
  const def = portalDef(found as NonNullable<typeof found>, a.role);
  const scope = await buildScope(a);
  const row: any = await getRecord(a.orgId, resource, id, scope);
  if (!row) return { problem: { status: 404, error: 'Record not found' } };
  const quote = resource === 'estimates', invoice = resource === 'arInvoices';
  if (quote && ['SUBMITTED', 'AWARDED'].includes(row.status)) {
    const errors = recordInvariantErrors(resource, row);
    if (Object.keys(errors).length) return { problem: { status: 422, error: 'Complete quotation submission details before generating this document.', errors } };
  }

  const company = normaliseCompanyProfile(a.config.company, a.org);
  const currencies = normaliseCurrencyConfig(a.config.currency, a.org.baseCurrency);
  const showTax = taxEnabled(a.config.tax);
  const cfg = financialDocConfig(resource, showTax), known = !!FINANCIAL_DOCUMENT_CONFIG[resource];
  const costLines = documentLines(row, def, showTax);
  const quoted = financialTotals(row, def, costLines, company);
  // Clients see selling prices, never the builder's cost and markup.
  const lines = quote ? clientQuoteLines(row, costLines, quoted.total - quoted.tax) : costLines;
  const t = quote ? financialTotals(row, def, lines, company) : quoted;
  const symbol = currencySymbol(t.currency), m = (v: number) => withSymbol(symbol, v);
  const status = String(row.status || 'DRAFT').toUpperCase();
  const number = String(row.number || (showTax && row.taxInvoiceNo) || row.tenderNo || row.certificateNo || row.vendorInvoiceNo || row.reference || '—');
  const kind = known ? sentence(cfg.title) : def.singular;

  const cache = new Map<string, Promise<any>>();
  const lookup = (target: string, value: unknown): Promise<any> => {
    const key = `${target}:${value}`;
    if (!cache.has(key)) cache.set(key, getResource(target) ? getRecord(a.orgId, target, String(value), scope) : Promise.resolve(null));
    return cache.get(key)!;
  };
  const partyResource = def.fields.find(f => f.key === cfg.partyKey)?.ref || 'clients';
  const partyId = row[cfg.partyKey] || row.clientId || row.vendorId || row.employeeId || row.accountId || row.parent || row.preparedBy || row.requestedBy || null;
  const party = partyId ? await lookup(partyResource, partyId) : null;
  const project = row.projectId && resourceFullyEnabled(a.config, 'projects') ? await lookup('projects', row.projectId) : null;
  // A record without a client of its own, such as a variation, is for the client of its job.
  const shown = party || (cfg.partyLabel === 'Client' && project?.clientId ? await lookup('clients', project.clientId) : null);
  const partyName = String(shown?.name || shown?.title || (resource === 'apBills' ? row.supplierName || 'Supplier missing — update this bill' : '') || (cfg.partyLabel === 'Client' ? 'Valued client' : ''));
  const address = [shown?.address, shown?.city].filter(Boolean).join(', ');

  const dueDate = row.dueDate ? date(row.dueDate) : '';
  const docDate = cfg.dateKey && row[cfg.dateKey] ? date(row[cfg.dateKey]) : quote ? 'Not set' : date(row.createdAt);
  const facts: DocumentFact[] = [
    { label: quote ? 'Prepared for' : invoice ? 'Billed to' : cfg.partyLabel, value: partyName, note: [address, shown?.email, shown?.phone].filter(Boolean).join('\n'), strong: true },
    { label: 'Date', value: docDate },
    quote ? { label: 'Valid until', value: row.noExpiry === true ? 'No expiry' : row.validUntil ? date(row.validUntil) : 'Not set' } : { label: 'Due date', value: dueDate },
    cfg.showPaid && t.paid > 0 ? { label: 'Balance due', value: m(t.balance), strong: true } : { label: resource === 'payRuns' ? 'Gross pay' : 'Total', value: m(t.total), strong: true },
  ].filter(f => f.value);

  // Fields the document has no place of its own for. Nothing filled in is dropped, only blanks.
  const placed = new Set<string>(['items', 'status', 'currency', 'number', 'name', 'title', 'projectId', 'clientId', 'vendorId', 'requestedBy', 'preparedBy',
    'date', 'periodEnd', 'dueDate', 'invoiceDate', 'billDate', 'paymentDate', 'orderDate', 'submittedDate', 'validUntil', 'closingDate', 'signedDate', 'requiredDate',
    'receivedDate', 'expenseDate', 'periodStart', 'deliveryDate', 'reference', 'taxInvoiceNo', 'tenderNo', 'certificateNo', 'vendorInvoiceNo', 'deliveryNote', 'bankAccount',
    cfg.partyKey, cfg.dateKey || '', cfg.amountKey || '', cfg.netKey || '', cfg.vatKey || '', cfg.paidKey || '', cfg.markupKey || '', def.amountKey || '', def.dateKey || '', ...cfg.fallbackKeys,
    ...(quote ? [...QUOTE_INTERNAL_FIELDS, 'workType'] : [])]);
  const notesKey = ['scope', 'notes', 'justification', 'description', 'narration', 'discrepancies'].find(k => typeof row[k] === 'string' && row[k].trim());
  if (notesKey) placed.add(notesKey);
  const show = async (f: any, v: any): Promise<string> => f.type === 'currency' ? m(Number(v) || 0) : f.type === 'percent' ? `${Number(v) || 0}%`
    : f.type === 'number' ? Number(v).toLocaleString('en-US') : f.type === 'date' ? date(v) : f.type === 'boolean' ? (v ? 'Yes' : 'No')
    : f.type === 'tags' ? (Array.isArray(v) ? v.join(', ') : String(v)) : f.type === 'select' ? statusLabel(v)
    : f.type === 'ref' ? await lookup(f.ref || 'clients', v).then(r => String(r?.name || r?.title || r?.number || '')) : String(v);
  const more: DocumentFact[] = [
    { label: 'Job', value: project ? [project.name || project.title, project.code].filter(Boolean).join(' · ') : '' },
    { label: 'Site', value: project?.location && project.location !== address ? String(project.location) : '' },
    { label: 'Reference', value: [row.reference, showTax && row.taxInvoiceNo, row.tenderNo, row.certificateNo, row.vendorInvoiceNo, row.deliveryNote].filter((v, i, all) => v && String(v) !== number && all.indexOf(v) === i).join(', ') },
    { label: 'Period ending', value: row.periodEnd && cfg.dateKey !== 'periodEnd' ? date(row.periodEnd) : '' },
    ...(quote || invoice ? [] : [{ label: 'Status', value: statusLabel(status) }]),
  ];
  for (const f of visibleFields(def, a.config)) {
    const v = row[f.key];
    if (f.type === 'items' || placed.has(f.key) || v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
    if (quote && f.type === 'number' && !Number(v)) continue;
    more.push({ label: f.label, value: await show(f, v) });
  }

  const taxed = showTax && !!t.tax, adjusted = quote && Math.abs(t.total - t.subtotal - t.tax) >= 0.005;
  const totals: DocumentModel['totals'] = [
    ...(taxed || adjusted ? [{ label: 'Subtotal', value: m(t.subtotal), kind: 'line' as const }] : []),
    ...(adjusted ? [{ label: 'Adjustment', value: m(t.total - t.subtotal - t.tax), kind: 'line' as const }] : []),
    ...(taxed ? [{ label: 'VAT', value: m(t.tax), kind: 'line' as const }] : []),
    { label: resource === 'payRuns' ? 'Gross pay' : 'Total', value: m(t.total), kind: resource === 'payRuns' ? 'line' : 'total' },
    ...(resource === 'payRuns' ? [{ label: 'Deductions', value: m(-(Number(row.deductions) || 0) || 0), kind: 'line' as const }, { label: 'Take-home pay', value: m(Number(row.netPay) || 0), kind: 'total' as const }] : []),
    ...(cfg.showDeposit && t.deposit > 0 ? [{ label: `Deposit to start, ${t.depositPct}%`, value: m(t.deposit), kind: 'after' as const }] : []),
    ...(cfg.showPaid && t.paid > 0 ? [{ label: 'Paid to date', value: m(t.paid), kind: 'after' as const }, { label: 'Balance due', value: m(t.balance), kind: 'after' as const }] : []),
  ];

  // A heading appears only when there is something to say under it.
  const payment = quote ? company.paymentTerms : documentPaymentTerms(resource, dueDate, company.paymentTerms);
  const retention = quote ? Number(row.retentionPct) || 0 : 0;
  const terms = [
    { label: 'Deposit', text: cfg.showDeposit && t.deposit > 0 ? `${t.depositPct}%, ${m(t.deposit)}, before work starts. The balance is ${m(t.depositBalance)}.` : '' },
    { label: 'Retention', text: retention > 0 ? `${retention}% is held from each payment until it is due for release.` : '' },
    { label: 'Payment', text: resource === 'payRuns' ? '' : payment },
    ...(cfg.showBank ? [{ label: 'Bank details', text: company.bankDetails }] : []),
    ...(notesKey ? scopeTerms(String(row[notesKey]), quote ? 'Other terms' : 'Notes') : []),
    { label: 'Client to provide', text: resource === 'payRuns' ? '' : company.clientMaterials },
    ...(cfg.showWarranty ? [{ label: 'Warranty', text: company.warrantyDelivery }] : []),
  ].filter(x => x.text.trim());

  const normal = quote ? ['SUBMITTED', 'AWARDED'] : invoice ? ['ISSUED', 'OVERDUE', 'PARTIALLY_PAID', 'PAID'] : [status];
  const view = quote ? clientPriceView(row, lines) : 'LINES';
  const base = currencies.base;
  return { doc: {
    ...(resource === 'payRuns' ? { pay: 'Person' } : {}), kind, number, heading: String(row.title || row.name || def.singular), mark: normal.includes(status) ? '' : statusLabel(status),
    // The mark beside the number says it is a draft, so the preview shows the words the client will read.
    intro: resource === 'payRuns' ? '' : documentIntro(resource, quote ? 'SUBMITTED' : status, company.quoteIntro, showTax),
    company, initials: companyInitials(company.displayName),
    companyLines: [
      [company.legalName !== company.displayName ? company.legalName : '', company.registrationNo ? `Reg. ${company.registrationNo}` : '', showTax && company.taxNo ? `VAT no. ${company.taxNo}` : ''],
      [company.address], [company.email, company.phone], [company.website],
    ].map(x => x.filter(Boolean).join(' · ')).filter(Boolean),
    facts, more: more.filter(f => f.value), currency: t.currency, symbol, rows: documentRows(resource === 'payRuns' ? withPayDetail(lines, amount) : lines, view), view, totals,
    reporting: t.currency !== base && hasRate(t.currency, currencies)
      ? `About ${withSymbol(currencySymbol(base), toBase(t.total, t.currency, currencies))} at 1 ${base} = ${currencies.rates[t.currency]} ${t.currency}` : '',
    total: t.total, balance: t.balance, paid: t.paid, deposit: t.deposit, depositPct: t.depositPct, terms,
    signatures: [{ title: `For ${company.displayName}`, name: company.preparedBy || 'Name, signature and date' },
      { title: quote ? 'Accepted by the client' : 'Authorised signatory', name: 'Name, signature and date' }],
    footerNote: resource === 'payRuns' ? '' : company.footerNote, row, party, partyName, shortTitle: known ? cfg.shortTitle : def.singular, prefix: def.prefix,
  } };
}
