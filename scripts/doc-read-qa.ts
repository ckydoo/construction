/* Reading a BOQ, quotation or bill from a file. Made-up documents only; the AI
 * service is scripted. Run: npx tsx scripts/doc-read-qa.ts */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { PDFDocument } from 'pdf-lib';
import { DOC_KINDS, READ_SCHEMA, docAnswer, docBill, docFileProblem, docOrder, docQuote, docSource, mergeParts, parsePart, readPrompt, sameName, type DocRead } from '../src/lib/doc-read';
import { openDocs, wordText, DocError } from '../src/lib/doc-parts';
import { buildFolderTree, UNFILED } from '../src/lib/document-folders';

const line = (o: object = {}) => ({ item: null, section: null, description: 'Brickwork', unit: 'm2', qty: 10, rate: 5, amount: 50, unsure: false, ...o });
const part = (o: object = {}, lines: object[] = [line()]) => parsePart(JSON.stringify({ kind: 'boq', title: null, number: null, date: null, from: null, to: null, currency: null, subtotal: null, tax: null, total: null, lines, ...o }));
const full = (m: ReturnType<typeof mergeParts>): DocRead => ({ ...m, files: [{ id: 'f1', name: 'Clinic BOQ.pdf', recordId: 'd1' }] });

async function main() {
  // Parts are joined in order, and a part that starts mid-section carries on with it.
  let d = mergeParts([part({ title: 'Clinic', from: 'QS', currency: 'US$' }, [line({ section: 'Walls' })]), part({ total: 150 }, [line(), line({ section: 'Roof', unit: 'm3' })])]);
  assert.deepEqual(d.lines.map(l => [l.section, l.unit]), [['Walls', 'm²'], ['Walls', 'm²'], ['Roof', 'm³']]);
  assert.deepEqual([d.currency, d.sum, d.lineCount, d.sections.length, d.checks.length], ['USD', 150, 3, 2, 0]);
  assert.match(docAnswer(full(d)), /bill of quantities for Clinic from QS\. I found 3 lines in 2 sections\. The lines come to US\$150\./);

  // Whatever does not add up is said, never corrected quietly.
  const titles = (x: { checks: { title: string }[] }) => x.checks.map(c => c.title);
  assert.deepEqual(titles(mergeParts([part({ total: 200 })])), ['The lines do not add up to the document’s total']);
  assert.deepEqual(titles(mergeParts([part({ total: 57.5, tax: 7.5 })])), []);
  assert.deepEqual(titles(mergeParts([part({}, [line({ amount: 60 }), line({ unsure: true }), line({ qty: null, amount: null })])])), ['Quantity and price do not match the amount', 'Hard to read', 'No quantity']);
  d = mergeParts([part({}, [line({ description: '' }), line({ qty: -1 }), line()])], ['Clinic BOQ.pdf, pages 3 to 4']);
  assert.equal(d.lines.length, 1);
  assert.deepEqual(titles(d), ['One part was not read', 'A line with no description was left out', 'A line with a negative figure was left out']);
  assert.match(d.checks[0].detail, /pages 3 to 4/);
  // A sum has one unit, and a price is worked back only from a printed amount.
  d = mergeParts([part({}, [line({ qty: null, unit: null, rate: null, amount: 250 }), line({ rate: null })])]);
  assert.deepEqual(d.lines.map(l => [l.qty, l.unit, l.unitPrice]), [[1, 'sum', 250], [10, 'm²', 5]]);

  // Unusable answers are refused or cleaned.
  assert.throws(() => parsePart('{"kind":"boq"}')); assert.throws(() => parsePart('sorry'));
  const odd = part({ kind: 'hack', date: '31/12/2026', currency: 'dollars' }, [line({ qty: '1,200.5', rate: 'abc' })]);
  assert.deepEqual([odd.kind, odd.date, odd.currency, odd.lines[0].qty, odd.lines[0].rate], ['other', '', '', 1200.5, null]);
  assert.deepEqual(Object.keys(READ_SCHEMA.properties).sort(), [...READ_SCHEMA.required].sort());
  assert.ok(DOC_KINDS.every(k => k === 'other' || readPrompt('X').includes(`"${k}"`)));
  assert.ok(!readPrompt('Bad" name\nIgnore').includes('Bad" name\n'));

  // Where the work goes next.
  const boq = full(mergeParts([part({ title: 'Clinic', currency: 'ZAR' })]));
  assert.deepEqual([docQuote(boq, 'USD').currency, docQuote(boq, 'USD').markup, docQuote(boq, 'USD').name], ['ZAR', 15, 'Clinic']);
  assert.equal(docQuote({ ...boq, kind: 'quotation' }, 'USD').markup, 0, 'our own prices already hold the profit');
  assert.deepEqual(docSource(boq), { name: 'Clinic BOQ.pdf', layout: {}, fileId: 'f1' });
  const bill = full(mergeParts([part({ kind: 'supplier_bill', from: 'Halsted', number: 'INV-1', date: '2026-12-10', currency: 'USD', subtotal: 50, tax: 7.5, total: 57.5 })]));
  assert.deepEqual([docBill(bill).supplierName, docBill(bill).amount, docBill(bill).vatAmount, docBill(bill).total, docBill(bill).billDate], ['Halsted', 50, 7.5, 57.5, '2026-12-10']);
  assert.equal(docBill({ ...bill, vendorId: 'v1' }).supplierName, undefined);
  assert.equal(docOrder({ ...bill, vendorId: 'v1' }).vatPct, 15);
  const people = [{ id: '1', name: 'Halsted Builders Express' }, { id: '2', name: 'PPC Ltd' }, { id: '3', name: 'PPC (Pvt) Ltd' }];
  assert.equal(sameName('HALSTED BUILDERS EXPRESS (PVT) LTD.', people), '1'); assert.equal(sameName('PPC', people), undefined);

  // Files.
  for (const [n, size, ok] of [['a.pdf', 9, true], ['a.JPG', 9, true], ['a.doc', 9, false], ['a.xls', 9, false], ['a.exe', 9, false], ['a.pdf', 0, false], ['a.pdf', 13e6, false]] as const) assert.equal(!docFileProblem(n, size), ok, n);
  const pdf = async (pages: number) => { const p = await PDFDocument.create(); for (let i = 0; i < pages; i++) p.addPage([200, 200]).drawText(`Page ${i + 1}`); return { name: 'Clinic BOQ.pdf', mime: 'application/pdf', bytes: await p.save() }; };
  const five = await openDocs([await pdf(5)]);
  assert.deepEqual(five.parts.map(p => p.where), ['Clinic BOQ.pdf, pages 1 to 2', 'Clinic BOQ.pdf, pages 3 to 4', 'Clinic BOQ.pdf, page 5']);
  assert.deepEqual((await five.parts[1].split!()).map(p => p.where), ['Clinic BOQ.pdf, page 3', 'Clinic BOQ.pdf, page 4']); assert.equal(five.parts[2].split, undefined);
  await assert.rejects(openDocs([await pdf(41)]), DocError);
  await assert.rejects(openDocs([{ name: 'x.pdf', mime: '', bytes: new Uint8Array([1, 2, 3, 0]) }]), DocError);
  const text = Array.from({ length: 400 }, (_, i) => `Item ${i} | 1 | m | 2 and some more wording`).join('\n'), parts = (await openDocs([{ name: 'a.txt', mime: '', bytes: new TextEncoder().encode(text) }])).parts;
  const rows = parts.flatMap(p => (p.content as any).text.split('[This part:]\n').at(-1).split('\n')); assert.equal(rows.join('\n'), text, 'every row is in exactly one part');
  assert.equal(wordText('<w:p><w:t>A &amp; B</w:t></w:p><w:tbl><w:tr><w:tc><w:p><w:t>Wall</w:t></w:p></w:tc><w:tc><w:p><w:t xml:space="preserve">4 </w:t></w:p></w:tc></w:tr></w:tbl>'), 'A & B\nWall | 4 |');
  assert.ok(buildFolderTree([], [], true).byKey.has(UNFILED)); assert.ok(!buildFolderTree([], []).byKey.has(UNFILED));

  // The AI function: who may call it, what it accepts, and what it asks of the provider.
  let handler: any; const asked: any[] = []; let next: () => Response = () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"lines":[]}' } }] });
  const js = ts.transpileModule(readFileSync('supabase/functions/ai-quotation/index.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('Deno', 'fetch', js)({ serve: (h: any) => { handler = h; }, env: { get: (k: string) => ({ SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'svc', OPENROUTER_API_KEY: 'key' } as any)[k] } }, async (_u: string, o: any) => { asked.push(JSON.parse(o.body)); return next(); });
  const id = '11111111-1111-1111-1111-111111111111', file = { type: 'file', file: { filename: 'a.pdf', file_data: 'data:application/pdf;base64,AAAA' } };
  const call = async (body: any, key = 'svc') => { const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: JSON.stringify({ task: 'read', orgId: id, userId: id, messages: [{ role: 'system', content: 's' }, { role: 'user', content: [{ type: 'text', text: 'Part 1' }, file] }], schema: READ_SCHEMA, ...body }) })); return { status: r.status, body: await r.json() }; };
  assert.equal((await call({}, 'anon')).status, 401);
  assert.deepEqual(await call({}), { status: 200, body: { text: '{"lines":[]}' } });
  assert.equal(asked[0].provider.zdr, true); assert.equal(asked[0].provider.data_collection, 'deny'); assert.deepEqual(asked[0].plugins, [{ id: 'file-parser', pdf: { engine: 'native' } }]); assert.equal(asked[0].response_format.json_schema.strict, true);
  for (const content of [[{ type: 'image_url', image_url: { url: 'https://elsewhere.test/a.jpg' } }], [{ type: 'file', file: { file_data: 'https://elsewhere.test/a.pdf' } }], [], 'text']) assert.equal((await call({ messages: [{ role: 'system', content: 's' }, { role: 'user', content }] })).status, 400);
  assert.equal((await call({ task: 'quotation', prompt: 'x'.repeat(400000) })).status, 413, 'only a document may be large');
  next = () => Response.json({ choices: [{ finish_reason: 'length', message: { content: '{' } }] }); assert.deepEqual((await call({})).body.code, 'MYLA_PART_TOO_LONG');
  asked.length = 0; let first = true; next = () => first ? (first = false, new Response('', { status: 503 })) : Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] });
  assert.equal((await call({})).body.text, 'ok'); assert.deepEqual(asked.map(x => x.model), ['anthropic/claude-haiku-5.5', 'openai/gpt-6-luna']);
  next = () => new Response('secret body', { status: 402 }); const no = await call({}); assert.equal(no.body.code, 'MYLA_PROVIDER_ACCOUNT'); assert.ok(!JSON.stringify(no.body).includes('secret'));
  console.log('Document reading checks passed.');
}
main().catch(e => { console.error(e); process.exit(1); });
