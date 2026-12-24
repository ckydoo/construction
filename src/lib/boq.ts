/* Reading a client's bill of quantities, and what goes back into it. This file
 * holds the rules only, on plain rows, so they can be checked without Excel.
 * boq-excel.ts opens and writes the actual file.
 *
 * One rule matters more than the others: a row with a quantity, a unit or a
 * price is either imported or listed as left out. Nothing disappears quietly. */
import type { QuoteLine } from './quote-studio';
import type { DocLine } from './financial';
import { round2 } from './quote-pricing';

export type Cell = string | number | null;
export type BoqSheet = { index: number; name: string; rows: { row: number; cells: Cell[] }[] };
export const BOQ_ROLES = ['itemNo', 'description', 'unit', 'qty', 'rate', 'amount'] as const;
export type BoqRole = typeof BOQ_ROLES[number];
export const BOQ_ROLE_LABELS: Record<BoqRole, string> = {
  itemNo: 'Item number', description: 'Work', unit: 'Unit', qty: 'Quantity', rate: 'Your price', amount: 'Worked out by Myla',
};
/** Column number (from 0) for each part, and the row the headings are on. */
export type BoqColumns = { header: number } & Partial<Record<BoqRole, number>>;
export type BoqLayout = Record<number, BoqColumns>;
/** Kept with the quotation so the priced file can go back in the same layout. */
export type BoqSource = { name: string; fileId?: string; /** Every file, when the work came from several photos. */ fileIds?: string[]; layout: BoqLayout };

export type BoqResult = {
  lines: QuoteLine[];
  bills: string[];
  /** Headings and notes that carry no quantity or price. They stay in the client's file. */
  notes: number;
  totals: number;
  leftOut: { where: string; text: string; why: string }[];
  check: { title: string; detail: string; line?: number }[];
};

const str = (v: Cell | undefined) => (v === null || v === undefined ? '' : String(v)).replace(/\s+/g, ' ').trim();
/** Reads 1,234.50, US$ 12 and (blank). Returns null when it is not a number. */
export function cellNumber(v: Cell | undefined): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = str(v).replace(/^(US\$|USD|ZWG|ZAR|\$|R)\s*/i, '').replace(/,(?=\d{3}(\D|$))/g, '');
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

const HEADINGS: [BoqRole, RegExp][] = [
  ['description', /^(item )?(description|particulars|details|work|works|scope|description of works?)( of works?)?$/],
  ['qty', /^(qty|quantity|quant|quantities)$/],
  ['unit', /^(unit|units|uom|u\/m|unit of measure)$/],
  ['rate', /^(unit )?(rate|price|unit price|unit cost)$/],
  ['amount', /^(amount|total|total amount|total price|sum|value|extension)$/],
  ['itemNo', /^(item|items|item no|no|ref|item ref|s\/n|sn|code)$/],
];
const headingRole = (v: Cell | undefined) => {
  // "Rate (US$)", "Amount US$", "QTY." all mean the plain word.
  const t = str(v).toLowerCase().replace(/\(.*?\)/g, '').replace(/us\$|usd|\$|zwg/g, '').replace(/[.:]/g, '').replace(/\s+/g, ' ').trim();
  return t ? HEADINGS.find(([, re]) => re.test(t))?.[0] : undefined;
};

export function detectColumns(sheet: BoqSheet): BoqColumns | null {
  for (const { row, cells } of sheet.rows.slice(0, 60)) {
    const found: BoqColumns = { header: row };
    cells.forEach((c, i) => { const role = headingRole(c); if (role && found[role] === undefined) found[role] = i; });
    // Without a description and a quantity this is a summary page or a letter.
    if (found.description !== undefined && found.qty !== undefined) return found;
  }
  return null;
}
export function detectLayout(sheets: BoqSheet[]): BoqLayout {
  return Object.fromEntries(sheets.map(s => [s.index, detectColumns(s)]).filter(([, c]) => c)) as BoqLayout;
}

const TOTAL = /^(sub ?-?total|total|grand total|page total|carried (forward|to)|brought forward|to (collection|summary)|collection|c\/f|b\/f|vat\b|value added tax)/i;
const PROVISIONAL = /provisional|prime cost|\bp\.? ?c\.? sum/i;
const BILL = /^(bill|section|element|part)\s*(no|number)?\.?\s*(\d+|[a-z]|[ivx]+)\b[\s.:–-]*(.*)$/i;
const SUM_UNIT = /^(sum|item|ls|l\/s|lump ?sum|prov\.? ?sum|p\.?c\.? ?sum)$/i;

const unitName = (v: string) => v.replace(/^(k?m|cm|mm)\^?2$/i, '$1²').replace(/^(k?m|cm|mm)\^?3$/i, '$1³').replace(/^(sq\.? ?m|sm)$/i, 'm²').replace(/^(cu\.? ?m|cum)$/i, 'm³').slice(0, 20);
const titleCase = (v: string) => /[a-z]/.test(v) ? v : v.charAt(0) + v.slice(1).toLowerCase();
/** "2. SUBSTRUCTURE" and "BILL NO 2 - SUBSTRUCTURE" are both the Substructure bill. */
const billTitle = (v: string) => titleCase(v.replace(/^[\s.:–-]+/, '').trim()).slice(0, 120);

export function parseBoq(sheets: BoqSheet[], layout: BoqLayout): BoqResult {
  const out: BoqResult = { lines: [], bills: [], notes: 0, totals: 0, leftOut: [], check: [] };
  const used = new Map<string, number>();
  const openBill = (title: string) => {
    const n = (used.get(title.toLowerCase()) || 0) + 1; used.set(title.toLowerCase(), n);
    return n > 1 ? `${title} (${n})` : title;
  };
  let alreadyPriced = 0;
  const several = sheets.filter(s => layout[s.index]).length > 1;

  for (const sheet of sheets) {
    const cols = layout[sheet.index];
    if (!cols) {
      const filled = sheet.rows.filter(r => r.cells.some(c => typeof c === 'number') && r.cells.some(c => typeof c === 'string' && c.trim())).length;
      if (filled) out.check.push({ title: `Sheet “${sheet.name}” was not read`, detail: 'It has no description and quantity columns, so it looks like a summary. Check that it holds no work to price.' });
      continue;
    }
    const at = (r: { cells: Cell[] }, role: BoqRole) => (cols[role] === undefined ? null : r.cells[cols[role]!] ?? null);
    const hasBills = sheet.rows.some(r => r.row > cols.header && (BILL.test(str(at(r, 'description'))) || BILL.test(str(at(r, 'itemNo')))));
    let section = openBill(billTitle(sheet.name) || 'Work'), awaitingTitle = false, named = false, context = '';

    // The sheet's own title often sits above the headings: "BILL NO 3 - ROOF".
    for (const r of sheet.rows.filter(r => r.row < cols.header)) {
      const m = r.cells.map(str).filter(Boolean).map(t => BILL.exec(t)).find(Boolean);
      if (m) { awaitingTitle = !m[4]; if (m[4]) { section = openBill(billTitle(m[4])); named = true; } }
      else if (awaitingTitle && str(r.cells.find(c => str(c)))) { section = openBill(billTitle(str(r.cells.find(c => str(c))))); awaitingTitle = false; named = true; }
    }

    for (const r of sheet.rows) {
      if (r.row <= cols.header) continue;
      const itemNo = str(at(r, 'itemNo')), description = str(at(r, 'description')), unit = unitName(str(at(r, 'unit')));
      const qtyCell = at(r, 'qty'), qty = cellNumber(qtyCell), rate = cellNumber(at(r, 'rate')), amount = cellNumber(at(r, 'amount'));
      const where = `${several ? `${sheet.name}, row` : 'Row'} ${r.row}`;
      const anything = r.cells.some(c => str(c));
      if (!anything) continue;
      if (headingRole(at(r, 'description')) === 'description') continue; // headings repeated on each page

      const label = description || r.cells.map(str).find(t => TOTAL.test(t)) || '';
      if (qty === null && TOTAL.test(label)) { out.totals++; context = ''; continue; }

      if (qty === null && !unit && !rate && !amount) {
        const text = description || itemNo;
        if (!text) { out.notes++; continue; }
        out.notes++;
        const bill = BILL.exec(description) || BILL.exec(`${itemNo} ${description}`.trim()) || BILL.exec(itemNo);
        if (bill) {
          const title = bill[4] || (BILL.test(itemNo) && !BILL.test(description) ? description : '');
          awaitingTitle = !title; if (title) { section = openBill(billTitle(title)); named = true; }
          context = ''; continue;
        }
        if (awaitingTitle && description) { section = openBill(billTitle(description)); awaitingTitle = false; named = true; context = ''; continue; }
        // Files with no "Bill 1" headings: a numbered or all-capitals title starts a section.
        const capitals = /[A-Z]{3}/.test(description) && !/[a-z]/.test(description);
        if (!hasBills && description.length <= 70 && (capitals && (!several || !named) || (/^\d+(\.0)?\.?$/.test(itemNo) && !several))) { section = openBill(billTitle(description)); named = true; context = ''; continue; }
        context = description || context;
        continue;
      }

      if (!description) {
        out.leftOut.push({ where, text: [itemNo, str(qtyCell), unit, rate ?? '', amount ?? ''].filter(x => x !== '').join(' · '), why: 'It has no description.' });
        continue;
      }
      if ((qty !== null && qty < 0) || (rate !== null && rate < 0) || (amount !== null && amount < 0)) {
        out.leftOut.push({ where, text: description, why: 'It has a negative figure.' }); continue;
      }

      const provisional = PROVISIONAL.test(description) || PROVISIONAL.test(section) || PROVISIONAL.test(context) || /prov|p\.?c/i.test(unit);
      const lumpSum = qty === null && (SUM_UNIT.test(unit) || (!unit && amount !== null));
      const useQty = qty ?? (lumpSum ? 1 : 0);
      const useRate = rate ?? (amount !== null && useQty ? amount / useQty : 0);
      const unitPrice = Math.round(useRate * 10000) / 10000;
      const index = out.lines.length;
      const isProvisional = provisional && unitPrice > 0;
      if (!isProvisional && unitPrice > 0) alreadyPriced++;
      if (qty === null && !lumpSum) out.check.push({ title: `${where} has no quantity`, detail: `${description.slice(0, 120)}. It is imported with a quantity of 0${str(qtyCell) ? ` because the file says “${str(qtyCell).slice(0, 30)}”` : ''}.`, line: index });
      else if (!unit && !lumpSum) out.check.push({ title: `${where} has no unit`, detail: `${description.slice(0, 120)}. Add the unit after you import.`, line: index });
      out.lines.push({
        description: description.slice(0, 500), detail: context.slice(0, 500), qty: useQty, unitPrice, total: round2(useQty * unitPrice), category: 'materials',
        ...(unit || lumpSum ? { unit: unit || 'sum' } : {}), section, ...(itemNo ? { itemNo: itemNo.slice(0, 30) } : {}),
        ...(isProvisional ? { provisional: true } : {}), source: `${sheet.index}:${r.row}`,
      });
      if (description.length > 500) out.check.push({ title: `${where} has a long description`, detail: 'Myla keeps the first 500 characters. The full wording stays in the client’s file.', line: index });
    }
  }
  out.bills = [...new Set(out.lines.map(l => l.section!))];
  const sums = out.lines.filter(l => l.provisional);
  if (sums.length) out.check.push({ title: sums.length === 1 ? '1 provisional sum' : `${sums.length} provisional sums`, detail: 'Set by the client. Kept as they are, with no markup.' });
  if (alreadyPriced) out.check.push({ title: `${alreadyPriced} ${alreadyPriced === 1 ? 'line already has' : 'lines already have'} a price`, detail: 'Myla uses it as your unit cost, so your markup is added on top. Check that this is what you want.' });
  return out;
}

export function parseSource(raw: unknown): BoqSource | null {
  try {
    const v = JSON.parse(String(raw || ''));
    return v && typeof v === 'object' && v.layout && typeof v.layout === 'object' ? v : null;
  } catch { return null; }
}

export type BoqFill = { sheet: number; row: number; rate: number; amount: number; rateCol?: number; amountCol?: number; qtyCol?: number };
/** Which cells of the client's file to fill, and the priced lines that have no place in it. */
export function boqFills(source: BoqSource, priced: DocLine[]): { fills: BoqFill[]; extra: DocLine[] } {
  const fills: BoqFill[] = [], extra: DocLine[] = [], seen = new Set<string>();
  for (const l of priced) {
    const [sheet, row] = String(l.source || '').split(':').map(Number);
    const cols = source.layout[sheet];
    // A copied line keeps the first one's place, so only the first may use it.
    if (!cols || !row || seen.has(l.source!)) { extra.push(l); continue; }
    seen.add(l.source!);
    fills.push({ sheet, row, rate: l.unitPrice, amount: l.total, rateCol: cols.rate, amountCol: cols.amount, qtyCol: cols.qty });
  }
  return { fills, extra };
}
