'use client';
/* Bring in a BOQ or quotation. A clear Excel file is read on the device; a PDF,
 * photo, Word file or unusual Excel file is read by Myla. The person sees what was found, what was
 * left out and why, before anything reaches the quotation. */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, ConfirmDialog, Icon, Spinner } from './ui';
import { BOQ_ROLES, BOQ_ROLE_LABELS, detectLayout, parseBoq, type BoqLayout, type BoqRole, type BoqSheet, type BoqSource } from '@/lib/boq';
import { chooseDocs, readFiles } from '@/lib/doc-client';
import { DOC_ACCEPT, DOC_KIND_LABELS, docMarkup, docSource, type DocRead } from '@/lib/doc-read';
import { money } from '@/lib/format';
import { problemFrom } from './MylaProblem';
import { MAX_ITEM_LINES } from '@/lib/financial';
import type { QuoteLine } from '@/lib/quote-studio';

export type ImportedBoq = { lines: QuoteLine[]; source: BoqSource; file: File; title?: string; clientId?: string; currency?: string; markup?: number };

export default function BoqImport({ org, canRead, replaces, onCancel, onImport }: { org: string; canRead: boolean; replaces: number; onCancel: () => void; onImport: (b: ImportedBoq) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<BoqSheet[]>([]);
  const [layout, setLayout] = useState<BoqLayout>({});
  const [sheetAt, setSheetAt] = useState(0);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [confirm, setConfirm] = useState(false), [over, setOver] = useState(false);
  const found = useMemo(() => parseBoq(sheets, layout), [sheets, layout]);
  const [steps, setSteps] = useState<string[]>([]), [doc, setDoc] = useState<DocRead | null>(null), [sent, setSent] = useState<File[]>([]);
  const stop = useRef<AbortController | null>(null), kept = useRef<{ ids?: string[] }>({});
  useEffect(() => () => stop.current?.abort(), []);
  const readable = sheets.filter(s => layout[s.index]);
  const sheet = readable.find(s => s.index === sheetAt) || readable[0];
  const n = doc ? doc.lines.length : found.lines.length;

  /** Myla reads the files and the result is shown for checking, like an Excel file. */
  async function readWithMyla(files: File[], again = false) {
    if (!again) kept.current = {};
    const control = stop.current = new AbortController();
    setProblem(''); setSent(files); setBusy(true); setSteps([]); setDoc(null);
    try {
      const { read } = await readFiles({ org, files, stop: control.signal, kept: kept.current, onStep: s => setSteps(all => [...(/^Read \d+ of/.test(s) && /^Read \d+ of/.test(all.at(-1) || '') ? all.slice(0, -1) : all), s]) });
      if (!read.lines.length) setProblem('Myla found no lines of work in this document. Check that it is the right file, or add the lines yourself.');
      else { setFile(files[0]); setDoc(read); setSheets([]); setLayout({}); }
    } catch (e) { if (!control.signal.aborted) setProblem(problemFrom(e, 'Reading took too long. Try again with fewer pages.').message); }
    finally { if (stop.current === control) { stop.current = null; setBusy(false); setSteps([]); } }
  }
  async function choose(list: File[]) {
    if (!list.length || busy) return;
    setProblem(''); setSent([]);
    const got = chooseDocs([], list), f = got.files[0];
    if (got.problem || !f) { setProblem(got.problem); return; }
    if (got.files.length > 1 || !/\.xlsx$/i.test(f.name)) {
      if (!canRead) { setProblem('Your plan or role reads Excel files here. Choose one that ends in .xlsx. Myla Assistant is needed for PDFs, photos and Word files.'); return; }
      return readWithMyla(got.files);
    }
    setBusy(true);
    let clear = false;
    try {
      const { readBoqFile } = await import('@/lib/boq-excel');
      const read = await readBoqFile(await f.arrayBuffer()), detected = detectLayout(read);
      clear = Object.keys(detected).length > 0;
      if (clear) { setDoc(null); setFile(f); setSheets(read); setLayout(detected); setSheetAt(Number(Object.keys(detected)[0] ?? 0)); }
      else if (!canRead) setProblem('Myla could not find the headings in this file. It needs a row with at least “Description” and “Qty” above the work.');
    } catch { setProblem('Myla could not open this file. Check that it opens in Excel and has no password, then try again.'); clear = true; }
    finally { setBusy(false); }
    if (!clear && canRead) await readWithMyla([f]);
  }
  /** The same headings on other sheets follow the change, so a nine-sheet BOQ is matched once. */
  function match(column: number, role: BoqRole | '') {
    if (!sheet) return;
    const head = (s: BoqSheet) => JSON.stringify(s.rows.find(r => r.row === layout[s.index]?.header)?.cells);
    setLayout(prev => Object.fromEntries(Object.entries(prev).map(([k, cols]) => {
      const s = sheets.find(x => x.index === Number(k))!;
      if (s.index !== sheet.index && head(s) !== head(sheet)) return [k, cols];
      const next = { ...cols };
      for (const r of BOQ_ROLES) if (next[r] === column || r === role) delete next[r];
      if (role) next[role] = column;
      return [k, next];
    })) as BoqLayout);
  }
  const headings = sheet ? sheet.rows.find(r => r.row === layout[sheet.index].header)!.cells : [];
  const columns = headings.map((h, i) => ({ i, name: String(h ?? '').trim(), example: sheet!.rows.filter(r => r.row > layout[sheet!.index].header).map(r => r.cells[i]).filter(v => v !== null && String(v).trim()).slice(0, i === layout[sheet!.index].itemNo ? 3 : 1).join(', ') })).filter(c => c.name || c.example);
  const ready = n > 0 && n <= MAX_ITEM_LINES;
  const finish = () => { if (file && doc) onImport({ lines: doc.lines, source: docSource(doc), file, title: doc.title, clientId: doc.clientId, currency: doc.currency, ...(docMarkup(doc, 1) ? {} : { markup: 0 }) }); else if (file) onImport({ lines: found.lines, source: { name: file.name, layout }, file }); };

  return <div className="space-y-5">
    <button type="button" onClick={onCancel} className="inline-flex min-h-11 items-center gap-2 text-[14px] muted hover:underline sm:min-h-0"><Icon name="ArrowLeft" size={15}/>Quotation</button>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="page-title">Import a BOQ or quotation</h1><p className="mt-1.5 text-[14px] muted">{canRead ? 'Use a PDF, photos, a Word file or an Excel file. ' : 'Use the client’s own Excel file. '}An Excel BOQ can go back in the same layout, with your prices in it.</p></div>
      <div className="flex gap-2"><Button onClick={onCancel}>Cancel</Button><Button variant="primary" disabled={!ready || busy} onClick={() => replaces ? setConfirm(true) : finish()}>{n ? `Import ${n.toLocaleString('en-US')} ${n === 1 ? 'line' : 'lines'}` : 'Import'}</Button></div>
    </div>
    <input ref={picker} type="file" multiple={canRead} accept={canRead ? DOC_ACCEPT : '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'} className="sr-only" tabIndex={-1} aria-label={canRead ? 'BOQ or quotation file' : 'Excel file'} onChange={e => { const list = Array.from(e.target.files || []); e.target.value = ''; void choose(list); }}/>
    {problem && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-[14px] text-red-800 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200">{problem}{sent.length > 0 && <button type="button" className="ml-2 font-semibold underline" onClick={() => void readWithMyla(sent, true)}>Try again</button>}</p>}

    {doc && !busy ? <DocFound doc={doc} onOther={() => picker.current?.click()}/> : !file || !sheet || busy && !!steps.length ? <div onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); void choose(Array.from(e.dataTransfer.files || [])); }}
      className={`rounded-lg border border-dashed px-6 py-14 text-center ${over ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-slate-300 dark:border-ink-700'}`}>
      {busy ? <div role="status" className="inline-flex flex-col items-start gap-2 text-left text-[15px]">{(steps.length ? steps : ['Opening the file']).map((s, i, all) => <p key={s} className={`flex items-center gap-2 ${i < all.length - 1 ? 'muted' : 'font-medium text-ink-900 dark:text-white'}`}>{i < all.length - 1 ? <Icon name="Check" size={16} className="text-emerald-600"/> : <Spinner/>}{s}</p>)}
        {steps.length > 0 && <button type="button" className="mt-1 min-h-10 font-semibold underline" onClick={() => stop.current?.abort()}>Stop</button>}</div> : <>
        <Icon name={canRead ? 'ScanText' : 'FileSpreadsheet'} size={28} className="mx-auto muted"/><p className="mt-3 text-[16px] font-semibold text-ink-900 dark:text-white">{canRead ? 'Drop the file here, or choose it' : 'Choose the client’s Excel file'}</p>
        <p className="mt-1 text-[14px] muted">{canRead ? 'For a paper BOQ, take one clear photo of each page. PDFs, photos and Word files go to the AI service to be read, and are kept in your Documents.' : 'Myla reads every sheet that has a description and a quantity column.'}</p><Button className="mt-4" icon="Upload" onClick={() => picker.current?.click()}>Choose a file</Button></>}
    </div> : <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-5">
        <Card className="flex flex-wrap items-center gap-3 p-4"><Icon name="FileSpreadsheet" size={22} className="muted"/><div className="min-w-0 flex-1"><p className="break-words text-[15px] font-semibold text-ink-900 dark:text-white">{file.name}</p>
          <p className="text-[13px] muted">{sheets.length} {sheets.length === 1 ? 'sheet' : 'sheets'} · {n} {n === 1 ? 'line' : 'lines'} in {found.bills.length} {found.bills.length === 1 ? 'bill' : 'bills'}</p></div>
          <Button loading={busy} onClick={() => picker.current?.click()}>Choose another file</Button></Card>
        <section><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-[17px] font-semibold text-ink-900 dark:text-white">Check the columns</h2>
          {readable.length > 1 && <label className="flex items-center gap-2 text-[14px]"><span className="muted">Sheet</span><select className="select !w-auto" value={sheet.index} onChange={e => setSheetAt(Number(e.target.value))}>{readable.map(s => <option key={s.index} value={s.index}>{s.name}</option>)}</select></label>}</div>
          <Card><table className="w-full table-fixed text-[14px]"><thead><tr className="border-b divider text-left"><th scope="col" className="px-4 py-3 font-medium muted">Column in the file</th><th scope="col" className="hidden px-4 py-3 font-medium muted sm:table-cell">Example</th><th scope="col" className="w-[52%] px-4 py-3 font-medium muted sm:w-[36%]">Goes into</th></tr></thead>
            <tbody className="divide-y divider">{columns.map(c => { const role = BOQ_ROLES.find(r => layout[sheet.index][r] === c.i) || ''; return <tr key={c.i}>
              <th scope="row" className="break-words px-4 py-3 text-left font-semibold">{c.name || `Column ${c.i + 1}`}</th><td className="hidden truncate px-4 py-3 muted sm:table-cell">{c.example || 'Empty'}</td>
              <td className="px-4 py-2"><select className="select" aria-label={`Where ${c.name || `column ${c.i + 1}`} goes`} value={role} onChange={e => match(c.i, e.target.value as BoqRole | '')}><option value="">Not used</option>{BOQ_ROLES.map(r => <option key={r} value={r}>{BOQ_ROLE_LABELS[r]}</option>)}</select></td></tr>; })}</tbody></table></Card></section>
        <section><h2 className="mb-3 text-[17px] font-semibold text-ink-900 dark:text-white">Bills</h2><Card><ul className="divide-y divider">{found.bills.map((b, i) => <li key={b} className="flex gap-3 px-4 py-3 text-[14px]"><span className="w-5 muted">{i + 1}</span><span className="min-w-0 flex-1 break-words font-medium">{b}</span><span className="muted">{found.lines.filter(l => l.section === b).length} lines</span></li>)}{!n && <li className="p-4 text-[14px] muted">No lines found with these columns.</li>}</ul></Card></section>
      </div>
      <aside className="space-y-5">
        <Card className="p-4"><h2 className="text-[17px] font-semibold text-ink-900 dark:text-white">What Myla found</h2>
          <dl className="mt-3 space-y-2.5 text-[14px]">{[['Bills', found.bills.length], ['Lines to price', n], ['Headings and notes', found.notes]].map(([k, v]) => <div key={k} className="flex justify-between"><dt className="muted">{k}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>)}
            <div className="flex justify-between border-t divider pt-2.5 text-[16px] font-semibold"><dt>Lines left out</dt><dd className="tabular-nums">{found.leftOut.length}</dd></div></dl>
          {found.leftOut.length ? <ul className="mt-3 max-h-72 space-y-2 overflow-y-auto text-[13px]">{found.leftOut.map((l, i) => <li key={i}><p className="font-semibold">{l.where}</p><p className="break-words muted">{l.text ? `${l.text}. ` : ''}{l.why}</p></li>)}</ul>
            : <p className="mt-3 text-[13px] muted">Every line was read. If one cannot be read, Myla lists it here.</p>}
          {n > MAX_ITEM_LINES && <p role="alert" className="mt-3 text-[13px] text-red-700 dark:text-red-300">One quotation holds up to {MAX_ITEM_LINES.toLocaleString('en-US')} lines. Split this file into two quotations.</p>}</Card>
        {found.check.length > 0 && <Card className="p-4"><h2 className="text-[17px] font-semibold text-ink-900 dark:text-white">To check, {found.check.length}</h2><ul className="mt-3 max-h-96 space-y-3 overflow-y-auto text-[13px]">{found.check.map((c, i) => <li key={i}><p className="font-semibold">{c.title}</p><p className="mt-0.5 break-words muted">{c.detail}</p></li>)}</ul></Card>}
      </aside>
    </div>}
    <ConfirmDialog safe open={confirm} onClose={() => setConfirm(false)} title="Replace the work in this quotation?" description={`The ${replaces} ${replaces === 1 ? 'line' : 'lines'} already there will be replaced by the ${n} lines from the file. The client, title and terms stay.`} confirmLabel="Replace" onConfirm={finish}/>
  </div>;
}

/** The result of a reading, before it replaces anything. */
function DocFound({ doc, onOther }: { doc: DocRead; onOther: () => void }) {
  const m = (v: number) => money(v, doc.currency || undefined);
  const facts: [string, string][] = [['Document', DOC_KIND_LABELS[doc.kind].replace(/^./, c => c.toUpperCase())], ['From', doc.from], ['Lines', doc.lineCount.toLocaleString('en-US')], ['Lines come to', doc.priced ? m(doc.sum) : 'No prices yet'], ['Document total', doc.total !== null ? m(doc.total) : '']];
  return <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
    <div className="min-w-0 space-y-5">
      <Card className="flex flex-wrap items-center gap-3 p-4"><Icon name="FileText" size={22} className="muted"/><p className="min-w-0 flex-1 break-words text-[15px] font-semibold text-ink-900 dark:text-white">{doc.files.map(f => f.name).join(', ')}</p><Button onClick={onOther}>Choose another file</Button></Card>
      <Card><table className="w-full table-fixed text-[14px]"><caption className="sr-only">Lines found</caption><thead><tr className="border-b divider text-left"><th scope="col" className="px-4 py-3 font-medium muted">Work</th><th scope="col" className="w-[72px] px-1 py-3 text-right font-medium muted sm:w-[120px]">Quantity</th><th scope="col" className="w-[112px] py-3 pl-1 pr-4 text-right font-medium muted sm:w-[130px]">Price</th></tr></thead>
        <tbody>{doc.lines.slice(0, 300).map((l, i) => <Fragment key={i}>{(l.section || '') !== (doc.lines[i - 1]?.section || '') && <tr><th scope="colgroup" colSpan={3} className="break-words bg-slate-50 px-4 py-2 text-left font-semibold dark:bg-ink-900">{l.section || 'Other work'}</th></tr>}
          <tr className="border-t divider align-top"><td className="break-words px-4 py-2.5">{l.itemNo && <span className="mr-2 muted">{l.itemNo}</span>}{l.description}</td><td className="break-words px-1 py-2.5 text-right tabular-nums">{l.qty.toLocaleString('en-US')} {l.unit}</td><td className="break-words py-2.5 pl-1 pr-4 text-right tabular-nums">{l.unitPrice ? m(l.unitPrice) : <span className="muted">None</span>}</td></tr></Fragment>)}</tbody></table>
        {doc.lines.length > 300 && <p className="border-t divider px-4 py-3 text-[14px] muted">The other {doc.lines.length - 300} lines are imported too.</p>}</Card>
    </div>
    <aside className="space-y-5 max-xl:order-first">
      <Card className="p-4"><h2 className="text-[17px] font-semibold text-ink-900 dark:text-white">What Myla found</h2><dl className="mt-3 space-y-2.5 text-[14px]">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="muted">{k}</dt><dd className="min-w-0 break-words text-right font-semibold tabular-nums">{v}</dd></div>)}</dl></Card>
      <Card className="p-4"><h2 className="text-[17px] font-semibold text-ink-900 dark:text-white">To check{doc.checks.length ? `, ${doc.checks.length}` : ''}</h2>{doc.checks.length ? <ul className="mt-3 max-h-96 space-y-3 overflow-y-auto text-[13px]">{doc.checks.map((c, i) => <li key={i}><p className="font-semibold">{c.title}</p><p className="break-words muted">{c.detail}</p></li>)}</ul> : <p className="mt-2 text-[13px] muted">Nothing stood out. Compare the lines with the document before you import, because AI can misread.</p>}</Card>
    </aside>
  </div>;
}
