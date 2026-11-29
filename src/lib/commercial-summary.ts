import { currencyBreakdown, toBase, type CurrencyConfig } from './currency';
import { billOutstanding, recognisedBill } from './payables';
type Row = Record<string, any>;
const openQuote = (r: Row) => ['DRAFT', 'INTERNAL_REVIEW', 'SUBMITTED'].includes(r.status);
/** A visible linked quotation replaces its enquiry, including terminal quotations.
 * Multiple quotations for one enquiry represent alternatives: count the largest
 * open amount, not their sum. Standalone quotes remain independent. */
export function pipelineRows(leads: Row[], quotes: Row[], cfg: CurrencyConfig) {
  const leadKey = (q: Row) => q.leadId || (q.sourceResource === 'leads' ? q.sourceId : null);
  const linked = new Set(quotes.map(leadKey).filter(Boolean));
  const groups = new Map<string, Row>();
  for (const q of quotes.filter(openQuote)) {
    const key = leadKey(q);
    if (!key) continue;
    const old = groups.get(key);
    if (!old || toBase(q.total, q.currency || cfg.base, cfg) > toBase(old.total, old.currency || cfg.base, cfg)) groups.set(key, q);
  }
  return { leads: leads.filter(l => l.status === 'OPEN' && !linked.has(l.id)), quotes: [...quotes.filter(q => openQuote(q) && !leadKey(q)), ...groups.values()] };
}
export function moneyByCurrency(invoices: Row[], bills: Row[], cfg: CurrencyConfig) {
  const issued = invoices.filter(r => ['ISSUED','PARTIALLY_PAID','PAID','OVERDUE'].includes(r.status));
  return {
    billed: currencyBreakdown(issued, 'total', cfg),
    receivables: currencyBreakdown(issued, r => Math.max(0, Number(r.total || 0) - Number(r.amountPaid || 0)), cfg),
    payables: currencyBreakdown(bills.filter(recognisedBill), billOutstanding, cfg),
  };
}
