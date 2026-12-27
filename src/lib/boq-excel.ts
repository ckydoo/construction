/* Opens and writes the Excel files for boq.ts. ExcelJS is large, so it is only
 * loaded when someone imports or exports a BOQ. */
import type { DocLine } from './financial';
import { boqFills, type BoqSheet, type BoqSource, type Cell } from './boq';
import { groupSections, sectionTitle, round2 } from './quote-pricing';

const load = async () => { const m: any = await import('exceljs'); return (m.default?.Workbook ? m.default : m) as typeof import('exceljs'); };

function cellValue(cell: any): Cell {
  if (cell.isMerged && cell.master !== cell) return null; // merged cells repeat their value
  let v = cell.value;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v || 'formula' in v || 'sharedFormula' in v) v = v.result ?? null;
    else if (Array.isArray(v.richText)) v = v.richText.map((t: any) => t.text).join('');
    else if ('text' in v) v = typeof v.text === 'object' ? (v.text?.richText || []).map((t: any) => t.text).join('') : v.text;
    else v = null;
  }
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return typeof v === 'number' || typeof v === 'string' ? v : v == null || typeof v === 'object' ? null : String(v);
}

export async function readBoqFile(data: ArrayBuffer): Promise<BoqSheet[]> {
  const Excel = await load();
  const book = new Excel.Workbook();
  await book.xlsx.load(data as any);
  return book.worksheets.map((ws, index) => {
    const rows: BoqSheet['rows'] = [];
    ws.eachRow({ includeEmpty: false }, (r, row) => {
      const cells: Cell[] = [];
      for (let c = 1; c <= Math.min(ws.columnCount, 40); c++) cells.push(cellValue(r.getCell(c)));
      rows.push({ row, cells });
    });
    return { index, name: ws.name, rows };
  });
}

type Quote = { title: string; number?: string; company: string; currency: string; lines: DocLine[]; contingency: number; contingencyPct: number; total: number };
const MONEY = '#,##0.00';
const bold = { bold: true };

function summarySheet(book: any, q: Quote, extra: DocLine[], name: string) {
  const ws = book.addWorksheet(name);
  ws.columns = [{ width: 8 }, { width: 52 }, { width: 18 }];
  ws.addRow([q.title]).font = { bold: true, size: 14 };
  ws.addRow([[q.company, q.number].filter(Boolean).join(' · ')]);
  ws.addRow([]);
  ws.addRow(['', 'Section', `Amount (${q.currency})`]).font = bold;
  const first = ws.rowCount + 1;
  groupSections(q.lines).forEach((s, i) => ws.addRow([i + 1, sectionTitle(s.name, groupSections(q.lines)), round2(s.rows.reduce((t, r) => t + r.line.total, 0))]));
  if (q.contingency) ws.addRow(['', `Contingency, ${q.contingencyPct}%`, q.contingency]);
  ws.addRow(['', 'Total', { formula: `SUM(C${first}:C${ws.rowCount})`, result: q.total }]).font = bold;
  ws.getColumn(3).numFmt = MONEY;
  if (extra.length) {
    ws.addRow([]); ws.addRow(['Included above, but not a line in the original file']).font = bold;
    for (const l of extra) ws.addRow(['', `${l.description} (${l.qty} ${l.unit || ''} at ${l.unitPrice})`, l.total]);
  }
}

/** The client's own file with rates and amounts filled in. Their formulas stay. */
export async function fillBoqFile(data: ArrayBuffer, source: BoqSource, q: Quote): Promise<{ bytes: ArrayBuffer; filled: number; extra: number }> {
  const Excel = await load();
  const book = new Excel.Workbook();
  await book.xlsx.load(data as any);
  const { fills, extra } = boqFills(source, q.lines);
  for (const f of fills) {
    // A line nobody has priced stays blank, because a zero would read as an offer to do it free.
    if (!f.rate) continue;
    const ws = book.worksheets[f.sheet]; if (!ws) continue;
    const row = ws.getRow(f.row);
    if (f.rateCol !== undefined) { const c = row.getCell(f.rateCol + 1); c.value = f.rate; if (!c.numFmt || c.numFmt === 'General') c.numFmt = MONEY; }
    if (f.amountCol !== undefined) {
      const c = row.getCell(f.amountCol + 1);
      if (c.formula) c.value = { ...(c.value as any), result: f.amount };
      else if (f.rateCol !== undefined && f.qtyCol !== undefined && typeof cellValue(row.getCell(f.qtyCol + 1)) === 'number')
        c.value = { formula: `ROUND(${row.getCell(f.qtyCol + 1).address}*${row.getCell(f.rateCol + 1).address},2)`, result: f.amount };
      else c.value = f.amount;
      if (!c.numFmt || c.numFmt === 'General') c.numFmt = MONEY;
    }
  }
  let name = 'Priced summary';
  for (let i = 2; book.getWorksheet(name); i++) name = `Priced summary ${i}`;
  summarySheet(book, q, extra, name);
  // Their totals are formulas over the cells just filled, so Excel must work them out again.
  book.calcProperties = { ...book.calcProperties, fullCalcOnLoad: true };
  return { bytes: await book.xlsx.writeBuffer() as unknown as ArrayBuffer, filled: fills.filter(f => f.rate).length, extra: extra.length };
}

/** A clean BOQ for a quotation that did not start from a client's file. */
export async function newBoqFile(q: Quote): Promise<ArrayBuffer> {
  const Excel = await load();
  const book = new Excel.Workbook();
  book.creator = q.company;
  summarySheet(book, q, [], 'Summary');
  const ws = book.addWorksheet('BOQ', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [{ width: 8 }, { width: 56 }, { width: 10 }, { width: 12 }, { width: 14 }, { width: 16 }];
  ws.addRow(['Item', 'Description', 'Unit', 'Qty', 'Rate', 'Amount']).font = bold;
  let no = 0;
  for (const [i, s] of groupSections(q.lines).entries()) {
    ws.addRow([]); ws.addRow(['', `Bill ${i + 1}: ${sectionTitle(s.name, groupSections(q.lines))}`]).font = bold;
    const first = ws.rowCount + 1;
    for (const { line: l } of s.rows) {
      no++;
      const n = ws.rowCount + 1;
      const row = ws.addRow([l.itemNo || no, l.detail ? `${l.description}\n${l.detail}` : l.description, l.unit || '', l.qty, l.unitPrice, { formula: `ROUND(D${n}*E${n},2)`, result: l.total }]);
      row.getCell(2).alignment = { wrapText: true, vertical: 'top' };
    }
    ws.addRow(['', `Total, ${sectionTitle(s.name, groupSections(q.lines))}`, '', '', '', { formula: `SUM(F${first}:F${ws.rowCount})`, result: round2(s.rows.reduce((t, r) => t + r.line.total, 0)) }]).font = bold;
  }
  ws.getColumn(5).numFmt = '#,##0.00##'; ws.getColumn(6).numFmt = MONEY;
  return await book.xlsx.writeBuffer() as unknown as ArrayBuffer;
}
