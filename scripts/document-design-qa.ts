/* The client document: one model and one layout behind the PDF, the preview and the phone view. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { scopeTerms, type DocumentModel } from '../src/lib/document-model';
import { PAGE, type Mark } from '../src/lib/document-layout';
import { renderToStaticMarkup } from 'react-dom/server';

const require = createRequire(import.meta.url);
const client = { id: 'c1', name: 'Moyo family', address: '14 Orchard Road', city: 'Harare', email: 'moyo@example.test', phone: '+263 77 555 0142' };
let row: any, config: any = {};
const mocks: Record<string, any> = {
  '@/lib/records': { getRecord: async (_o: string, resource: string) => resource === 'clients' ? client : row },
  '@/lib/access': { buildScope: async () => ({}) },
  'next/font/local': { default: () => ({ className: 'paper' }), __esModule: true },
};
function load(path: string) {
  const code = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const loaded: any = {};
  vm.runInThisContext(`(function(exports, require) {${code}\n})`)(loaded, (id: string) => mocks[id] ?? (id === './ui' ? { Icon: () => null } : require(id.startsWith('@/') ? resolve('src', id.slice(2)) : id)));
  return loaded;
}
mocks['@/lib/document-model'] = load('src/lib/document-model.ts');
const { documentPages } = load('src/lib/document-pdf.ts');
const screen = load('src/components/DocumentPages.tsx');
const auth = () => ({ orgId: 'qa', role: 'OWNER', config, org: { name: 'QA Builders', baseCurrency: 'USD' } });
const open = async (resource: string, r: any): Promise<{ doc: DocumentModel; pages: Mark[][]; words: string[] }> => {
  row = { id: 'x', clientId: 'c1', currency: 'USD', createdAt: '2026-12-22', ...r };
  const { doc, problem } = await mocks['@/lib/document-model'].loadDocument(auth(), resource, 'x');
  assert.ok(doc, JSON.stringify(problem));
  const pages: Mark[][] = await documentPages(doc);
  return { doc, pages, words: pages.flat().flatMap(m => (m.t === 'text' ? [m.s] : [])) };
};
const line = (section: string, description: string, qty: number, unitPrice: number) => ({ section, description, qty, unit: 'm²', unitPrice, total: qty * unitPrice });
const quote = { number: 'EST-0031', name: 'Moyo house', status: 'DRAFT', markup: 25, submittedDate: '2026-12-22', validUntil: '2027-01-31', depositPct: 10, retentionPct: 5,
  items: [line('Foundations', 'Footings', 14, 180), line('Walls', 'Brickwork', 148, 42)], total: 10920, scope: 'Included: labour.\nNot included: council fees.' };

async function main() {
  for (const [view, rates, headings] of [['LINES', true, true], ['SECTION', false, true], ['TOTAL', false, false]] as const) {
    const { doc, words } = await open('estimates', { ...quote, clientPrices: view });
    assert.equal(words.includes('225.00'), rates, `${view}: rates`); assert.equal(words.includes('Rate'), rates, `${view}: rate heading`);
    assert.equal(words.includes('3,150.00'), headings, `${view}: section amounts`);
    assert.ok(words.includes('US$10,920.00') && words.includes('US$1,092.00'), `${view}: total and deposit`);
    assert.ok(words.includes('Brickwork'), `${view}: the work is always listed`);
    // The builder's cost and markup never reach the client's copy, in any view.
    const printed = `${words.join(' ')} ${renderToStaticMarkup(screen.DocumentList({ doc }))}`;
    for (const secret of ['180.00', '42.00', '2,520.00', '8,736', 'arkup']) assert.ok(!printed.includes(secret), `${view} shows ${secret}`);
  }
  const draft = await open('estimates', quote), sent = await open('estimates', { ...quote, status: 'SUBMITTED', submissionReviewed: true });
  assert.ok(draft.words.includes('EST-0031 · Draft')); assert.ok(sent.words.includes('EST-0031'));
  assert.ok(!draft.words.some(w => /finance department|agreed separately|Unless otherwise stated/.test(w)), 'wording nobody typed is left out');
  config = { company: { bankDetails: 'CBZ 0123456', warrantyDelivery: 'Six months' } };
  const filled = await open('estimates', quote);
  assert.ok(filled.words.includes('CBZ 0123456') && filled.words.includes('Six months'), 'wording the company typed is printed');
  config = {};

  const paid = await open('arInvoices', { number: 'INV-1', name: 'Claim 1', status: 'PARTIALLY_PAID', invoiceDate: '2026-12-20', dueDate: '2027-01-19', amount: 1000, total: 1000, amountPaid: 400, items: [{ description: 'Walls', qty: 1, unitPrice: 1100, total: 1100, source: 'work:0' }, { description: 'Retention', qty: 1, unitPrice: -100, total: -100, source: 'retention' }] });
  assert.ok(paid.words.includes('US$600.00') && paid.words.includes('US$400.00') && paid.words.includes('-100.00'), 'paid, balance and deductions');
  assert.ok((await open('arInvoices', { number: 'INV-2', status: 'VOID', total: 5 })).words.includes('INV-2 · Void'), 'a void invoice says so');
  config = { tax: { enabled: true, rate: 15 }, company: { taxNo: '200123' } };
  const taxed = await open('arInvoices', { number: 'INV-3', status: 'ISSUED', amount: 100, vatAmount: 15, total: 115, items: [{ description: 'Work', qty: 1, unitPrice: 100, total: 100 }] });
  assert.ok(['Tax invoice', 'Subtotal', 'VAT', 'US$15.00', 'US$115.00', 'VAT no. 200123'].every(w => taxed.words.includes(w)), taxed.words.join('|'));
  config = {};

  // A long bill of quantities: every line is there, in order, inside the page.
  const items = Array.from({ length: 700 }, (_, i) => line(`Section ${Math.floor(i / 40)}`, i % 9 ? `Item ${i} <b>&"` : `Item ${i} ${'measured as laid including waste and laps '.repeat(i % 27 ? 3 : 90)}`, 1234.5, 98765.4321));
  const long = await open('estimates', { ...quote, items, total: 0, markup: 10 });
  const seen = long.words.flatMap(w => /^Item (\d+) /.exec(w)?.[1] ?? []).map(Number);
  assert.deepEqual(seen, items.map((_, i) => i)); assert.ok(long.pages.length > 20);
  for (const [n, marks] of [...long.pages.entries(), ...draft.pages.entries(), ...taxed.pages.entries()]) for (const m of marks) {
    const width = m.t === 'text' ? (m.end ?? m.x) - m.x : m.w;
    assert.ok(m.x >= 55.9 && m.x + width <= PAGE.w - 55.9 && m.y > 0 && m.y <= PAGE.h - 32, `page ${n + 1}: ${JSON.stringify(m)}`);
  }
  assert.ok(long.words.includes(`Page ${long.pages.length} of ${long.pages.length}`));
  const svg = renderToStaticMarkup(screen.DocumentSheets({ doc: long.doc, pages: long.pages }));
  assert.ok(!svg.includes('<b>') && svg.includes('&lt;b&gt;&amp;&quot;'), 'typed text cannot become part of the page');

  assert.deepEqual(scopeTerms('Includes all labour.\nExcludes approvals.\nThe client provides water.', 'Other terms'), [
    { label: 'Included', text: 'Includes all labour.' }, { label: 'Not included', text: 'Excludes approvals.' }, { label: 'Other terms', text: 'The client provides water.' }]);
  assert.deepEqual(scopeTerms('Included:\n- labour\n- plant\n\nCall first', 'Notes'), [{ label: 'Included', text: '- labour\n- plant' }, { label: 'Notes', text: 'Call first' }]);
  console.log(`PASS: client documents show the right prices in each view, hide cost and markup, keep all ${items.length} lines on ${long.pages.length} pages and inside the margins.`);
}
main().catch(e => { console.error(e); process.exitCode = 1; });
