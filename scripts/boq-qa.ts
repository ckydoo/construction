/* Imports a made-up BOQ, prices it and reads the exported file back. */
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { cellNumber, detectLayout, parseBoq, parseSource } from '../src/lib/boq';
import { fillBoqFile, newBoqFile, readBoqFile } from '../src/lib/boq-excel';
import { quotePrice } from '../src/lib/quote-pricing';

async function main() {
  const book = new ExcelJS.Workbook();
  const letter = book.addWorksheet('Cover'); letter.addRow(['Clinic extension, Rusape']);
  const s1 = book.addWorksheet('Bill 1-2');
  s1.addRows([
    ['CLINIC EXTENSION'], [],
    ['Item', 'Description', 'Unit', 'Qty', 'Rate (US$)', 'Amount (US$)'],
    ['', 'BILL NO. 1'], ['', 'PRELIMINARIES'],
    ['A', 'Site establishment', 'Item', null, null, null],
    ['', 'Total Bill No. 1 to summary'],
    ['', 'BILL NO. 2 - SUBSTRUCTURE'], ['', 'Excavation, in earth:'],
    ['A', 'To reduced level', 'm3', 640, null, null],
    ['B', 'Trenches, up to 1.5 m', 'm3', '1,310.5', null, null],
    ['C', 'Damp-proof membrane', '', 1150, null, null],
    ['D', 'Dewatering', 'hr', 'rate only', null, null],
    ['E', '', 'm2', 12, null, null],
    ['', 'Total'],
  ]);
  s1.getCell('F15').value = { formula: 'SUM(F10:F14)', result: 0 } as any;
  s1.mergeCells('A1:F1');
  const s2 = book.addWorksheet('Provisional sums');
  s2.addRows([['REF', 'PARTICULARS', 'QTY', 'UNIT', 'RATE', 'AMOUNT'], ['1', 'Provisional sum for electrical', null, null, null, 25000], ['2', 'Signage', 1, 'sum', null, null]]);
  const summary = book.addWorksheet('Summary'); summary.addRows([['Bill', 'Amount'], ['Preliminaries', 0], ['Substructure', 0]]);
  const data = await book.xlsx.writeBuffer() as any;

  const sheets = await readBoqFile(data);
  const layout = detectLayout(sheets);
  assert.deepEqual(Object.keys(layout), ['1', '2']);
  const r = parseBoq(sheets, layout);
  assert.deepEqual(r.bills, ['Preliminaries', 'Substructure', 'Provisional sums']);
  assert.equal(r.lines.length, 7);
  assert.equal(r.lines[0].qty, 1);                       // "Item" with no quantity is a lump sum
  assert.equal(r.lines[1].detail, 'Excavation, in earth:'); // the heading a line depends on travels with it
  assert.equal(r.lines[1].unit, 'm³');
  assert.equal(r.lines[2].qty, 1310.5);
  assert.equal(r.lines[5].provisional, true); assert.equal(r.lines[5].unitPrice, 25000);
  assert.equal(r.lines[6].provisional, undefined);       // no figure from the client, so it is ours to price
  assert.equal(r.totals, 2);
  assert.deepEqual(r.leftOut.map(l => l.where), ['Bill 1-2, row 14']);
  assert.ok(r.check.some(c => /row 13 has no quantity/.test(c.title)));
  assert.ok(r.check.some(c => /row 12 has no unit/.test(c.title)));
  assert.ok(r.check.some(c => /Summary.* was not read/.test(c.title)));

  const costs = [5000, 6.5, 9, 1.1, 40, 25000, 300];
  const cost = r.lines.map((l, i) => ({ ...l, unitPrice: costs[i], total: l.qty * costs[i], buildUp: { materials: 1 } }));
  const price = quotePrice(cost, 12, 5);
  assert.equal(price.lines[1].unitPrice, 7.28);
  assert.equal(price.lines[5].unitPrice, 25000);
  assert.equal(price.total, Math.round((price.lines.reduce((t, l) => t + l.total, 0) + price.contingency) * 100) / 100);
  const quote = { title: 'Clinic', company: 'QA', currency: 'USD', lines: [...price.lines, { description: 'Extra gate', detail: '', qty: 1, unitPrice: 100, total: 100 }], contingency: price.contingency, contingencyPct: 5, total: price.total + 100 };
  const filled = await fillBoqFile(data, { name: 'x', layout }, quote);
  assert.equal(filled.filled, 7); assert.equal(filled.extra, 1);
  const back = new ExcelJS.Workbook(); await back.xlsx.load(filled.bytes as any);
  const b = back.getWorksheet('Bill 1-2')!;
  assert.equal(b.getCell('E10').value, 7.28); assert.equal(b.getCell('F10').result, 4659.2);
  assert.equal(b.getCell('B10').value, 'To reduced level');
  assert.equal(b.getCell('F15').formula, 'SUM(F10:F14)');  // the client's own formulas survive
  assert.equal(back.getWorksheet('Provisional sums')!.getCell('F2').value, 25000);
  const text = JSON.stringify([...back.worksheets].map(w => w.getSheetValues()));
  assert.ok(!text.includes('buildUp') && !/"value":6\.5\b/.test(text) && !text.includes(',6.5,'), 'our unit cost must not reach the client');

  // Our own export can be imported again without losing a line.
  const own = await readBoqFile(await newBoqFile(quote));
  const again = parseBoq(own, detectLayout(own));
  assert.equal(again.lines.length, 8); assert.equal(again.leftOut.length, 0);
  assert.deepEqual(again.bills, ['Preliminaries', 'Substructure', 'Provisional sums', 'Other work']);

  assert.equal(cellNumber('US$ 1,234.50'), 1234.5); assert.equal(cellNumber('A1'), null); assert.equal(cellNumber(''), null);
  assert.equal(parseSource('nonsense'), null);
  console.log('PASS: BOQ import keeps or reports every row; export fills the client’s file, keeps their formulas and never shows our cost.');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
