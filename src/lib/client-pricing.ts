import { money } from './format';
import type { DocLine } from './financial';
import { quotePrice, withContingency } from './quote-pricing';

const cents = (v: number) => Math.round(v * 100);

/** Quotation lines are stored at the builder's cost, with one markup on top.
 *  A client must never see that split, so spread the markup across the lines
 *  and make them add up to the quoted total exactly. Lines are left alone when
 *  there is no markup to spread (total at or below the line sum). */
export function clientPricedLines(lines: DocLine[], total: number): DocLine[] {
  const sum = lines.reduce((t, l) => t + (Number(l.total) || 0), 0);
  if (!(sum > 0) || !(cents(total) > cents(sum))) return lines;
  const factor = total / sum;
  const totals = lines.map(l => cents((Number(l.total) || 0) * factor));
  // Put the odd cents left by rounding on the largest line.
  const largest = totals.reduce((best, v, i) => (v > totals[best] ? i : best), 0);
  totals[largest] += cents(total) - totals.reduce((t, v) => t + v, 0);
  return lines.map((l, i) => ({
    ...l,
    total: totals[i] / 100,
    unitPrice: l.qty ? Math.round((totals[i] / 100 / l.qty) * 10000) / 10000 : l.unitPrice,
  }));
}

/** The lines a client sees, at the prices they pay. Uses the pricing rule in
 *  quote-pricing.ts; an older quotation whose saved total was worked out
 *  another way keeps that total. */
export function clientQuoteLines(row: any, costLines: DocLine[], total: number): DocLine[] {
  const price = quotePrice(costLines, row?.markup, row?.contingencyPct);
  return Math.abs(price.total - total) < 0.005 ? withContingency(price, row?.contingencyPct) : clientPricedLines(costLines, total).map(({ buildUp: _cost, ...l }) => l);
}

/** Unit rates may need more than two decimals for quantity × rate to match. */
export function unitRate(v: number, currency: string): string {
  if (Math.abs(v * 100 - Math.round(v * 100)) < 1e-6) return money(v, currency);
  try { return new Intl.NumberFormat('en-ZW', { style: 'currency', currency, maximumFractionDigits: 4 }).format(v); }
  catch { return money(v, currency); }
}

/** Working fields on a quotation that must not print on the client's copy. */
export const QUOTE_INTERNAL_FIELDS = ['name', 'scope', 'leadId', 'noExpiry', 'submissionReviewed',
  'contingencyPct', 'depositPct', 'retentionPct', 'clientPrices', 'boqSource'];
