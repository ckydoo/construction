/* How a quotation is priced, in one place. Lines are kept at the builder's
 * cost. The client's rate is the cost plus the markup, and every amount is
 * quantity × that rate, so the sections add up to the quotation total and the
 * same figures can carry into the contract, claims and Excel. */
import type { DocLine } from './financial';
import { round2 } from './round';

const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
export { round2 };
export const round4 = (v: number) => Math.round(v * 10000) / 10000;
const pct = (v: unknown) => Math.min(1000, Math.max(0, num(v)));

/** The client's rate for one unit. Small rates keep four decimals, or a
 *  markup on a US$0.15 brick would be lost in the rounding. Provisional sums
 *  are set by the client, so they carry no markup. */
export function sellingRate(line: Pick<DocLine, 'unitPrice' | 'provisional'>, markup: unknown): number {
  const cost = num(line.unitPrice);
  if (line.provisional) return cost;
  const rate = cost * (1 + pct(markup) / 100);
  return rate >= 10 ? round2(rate) : round4(rate);
}

export function sellingLines(lines: DocLine[], markup: unknown): DocLine[] {
  return lines.map(l => {
    const { buildUp: _cost, ...line } = l;
    const unitPrice = sellingRate(l, markup);
    return { ...line, unitPrice, total: round2(num(l.qty) * unitPrice) };
  });
}

export const CONTINGENCY = 'Contingency';
export const OTHER_WORK = 'Other work';
/** What to call a section. Work without a section is "Work" until there is another
 *  section beside it. The builder, the client and Excel all use this name. */
export const sectionTitle = (name: string, all: { name: string }[]) =>
  name || (all.some(s => s.name && s.name !== CONTINGENCY) ? OTHER_WORK : 'Work');

export type QuotePrice = {
  /** Client-priced lines, in the same order as the cost lines. No contingency line. */
  lines: DocLine[];
  cost: number; work: number; contingency: number; total: number; profit: number;
};
export function quotePrice(lines: DocLine[], markup: unknown, contingencyPct: unknown): QuotePrice {
  const priced = sellingLines(lines, markup);
  const cost = round2(lines.reduce((t, l) => t + round2(num(l.qty) * num(l.unitPrice)), 0));
  const work = round2(priced.reduce((t, l) => t + l.total, 0));
  const contingency = round2(work * Math.min(100, pct(contingencyPct)) / 100);
  return { lines: priced, cost, work, contingency, total: round2(work + contingency), profit: round2(work - cost) };
}

/** The contingency as a line of its own, for the client copy and the contract. */
export function withContingency(price: QuotePrice, contingencyPct: unknown): DocLine[] {
  if (!price.contingency) return price.lines;
  return [...price.lines, {
    section: CONTINGENCY, description: `${CONTINGENCY}, ${Math.min(100, pct(contingencyPct))}%`, detail: '', qty: 1, unit: 'sum',
    unitPrice: price.contingency, total: price.contingency, provisional: true,
  }];
}

export type LineSection<T> = { name: string; rows: { line: T; index: number }[] };
/** Lines grouped by section, in the order the sections first appear. */
export function groupSections<T extends { section?: string }>(lines: T[]): LineSection<T>[] {
  const out = new Map<string, LineSection<T>>();
  lines.forEach((line, index) => {
    const name = String(line.section || '').trim();
    if (!out.has(name)) out.set(name, { name, rows: [] });
    out.get(name)!.rows.push({ line, index });
  });
  return [...out.values()];
}
export const hasSections = (lines: { section?: string }[]) => lines.some(l => !!String(l.section || '').trim());

/** What the client's copy shows. */
export const CLIENT_PRICE_VIEWS = [
  { id: 'SECTION', label: 'By section' },
  { id: 'LINES', label: 'Every line' },
  { id: 'TOTAL', label: 'Total only' },
] as const;
export type ClientPriceView = typeof CLIENT_PRICE_VIEWS[number]['id'];
/** Quotations saved before sections existed keep showing every line. */
export function clientPriceView(row: any, lines: { section?: string }[]): ClientPriceView {
  const v = String(row?.clientPrices || '');
  if (v === 'TOTAL') return 'TOTAL';
  return v === 'SECTION' && hasSections(lines) ? 'SECTION' : 'LINES';
}

export type DocumentRow =
  | { kind: 'heading'; text: string; amount: number | null }
  | { kind: 'line'; line: DocLine; no: number; priced: boolean };
/** The table on a printed document. Sections become headings with their total;
 *  the view decides which prices show, never which work is listed. */
export function documentRows(lines: DocLine[], view: ClientPriceView = 'LINES'): DocumentRow[] {
  const rows: DocumentRow[] = [];
  let no = 0;
  // A claim for a whole section already names it, and retention or a deposit belongs to none.
  const claim = lines.some(l => /^(work|var:)/.test(l.source || ''));
  const sections = groupSections(lines);
  for (const s of sections) {
    if (claim ? s.name && s.rows.some(r => /^work:/.test(r.line.source || '')) : s.name || hasSections(lines)) rows.push({
      kind: 'heading', text: sectionTitle(s.name, sections),
      amount: view === 'TOTAL' ? null : round2(s.rows.reduce((t, r) => t + num(r.line.total), 0)),
    });
    for (const r of s.rows) rows.push({ kind: 'line', line: r.line, no: ++no, priced: view === 'LINES' });
  }
  return rows;
}
