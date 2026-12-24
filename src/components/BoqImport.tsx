'use client';
/* Bring in the client's own Excel BOQ. The person sees what was found, what was
 * left out and why, before anything reaches the quotation. */
import { useMemo, useRef, useState } from 'react';
import { Button, Card, ConfirmDialog, Icon, Spinner } from './ui';
import { BOQ_ROLES, BOQ_ROLE_LABELS, detectLayout, parseBoq, type BoqLayout, type BoqRole, type BoqSheet, type BoqSource } from '@/lib/boq';
import { MAX_ITEM_LINES } from '@/lib/financial';
import type { QuoteLine } from '@/lib/quote-studio';

const MAX_MB = 12;
export type ImportedBoq = { lines: QuoteLine[]; source: BoqSource; file: File };

export default function BoqImport({ replaces, onCancel, onImport }: { replaces: number; onCancel: () => void; onImport: (b: ImportedBoq) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<BoqSheet[]>([]);
  const [layout, setLayout] = useState<BoqLayout>({});
  const [sheetAt, setSheetAt] = useState(0);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [confirm, setConfirm] = useState(false), [over, setOver] = useState(false);
  const found = useMemo(() => parseBoq(sheets, layout), [sheets, layout]);
  const readable = sheets.filter(s => layout[s.index]);
  const sheet = readable.find(s => s.index === sheetAt) || readable[0];
  const n = found.lines.length;

  async function choose(f?: File | null) {
    if (!f) return;
    setProblem('');
    if (!/\.xlsx$/i.test(f.name)) { setProblem('Choose an Excel file that ends in .xlsx. If yours ends in .xls, open it in Excel and save it as .xlsx first.'); return; }
    if (f.size > MAX_MB * 1024 * 1024) { setProblem(`This file is larger than ${MAX_MB} MB.`); return; }
    setBusy(true);
    try {
      const { readBoqFile } = await import('@/lib/boq-excel');
      const read = await readBoqFile(await f.arrayBuffer()), detected = detectLayout(read);
      setFile(f); setSheets(read); setLayout(detected); setSheetAt(Number(Object.keys(detected)[0] ?? 0));
      if (!Object.keys(detected).length) setProblem('Myla could not find the headings in this file. It needs a row with at least “Description” and “Qty” above the work.');
    } catch { setProblem('Myla could not open this file. Check that it opens in Excel and has no password, then try again.'); }
    finally { setBusy(false); if (picker.current) picker.current.value = ''; }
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
  const finish = () => { if (file) onImport({ lines: found.lines, source: { name: file.name, layout }, file }); };

  return <div className="space-y-5">
    <button type="button" onClick={onCancel} className="inline-flex min-h-11 items-center gap-2 text-[14px] muted hover:underline sm:min-h-0"><Icon name="ArrowLeft" size={15}/>Quotation</button>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="page-title">Import a BOQ</h1><p className="mt-1.5 text-[14px] muted">Use the client’s own Excel file. You can send it back in the same layout, with your prices in it.</p></div>
      <div className="flex gap-2"><Button onClick={onCancel}>Cancel</Button><Button variant="primary" disabled={!ready || busy} onClick={() => replaces ? setConfirm(true) : finish()}>{n ? `Import ${n.toLocaleString('en-US')} ${n === 1 ? 'line' : 'lines'}` : 'Import'}</Button></div>
    </div>
    <input ref={picker} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" tabIndex={-1} aria-label="Excel file" onChange={e => choose(e.target.files?.[0])}/>
    {problem && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-[14px] text-red-800 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200">{problem}</p>}

    {!file || !sheet ? <div onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); void choose(e.dataTransfer.files?.[0]); }}
      className={`rounded-lg border border-dashed px-6 py-14 text-center ${over ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-slate-300 dark:border-ink-700'}`}>
      {busy ? <p className="inline-flex items-center gap-2 text-[15px]"><Spinner/>Reading the file…</p> : <>
        <Icon name="FileSpreadsheet" size={28} className="mx-auto muted"/><p className="mt-3 text-[16px] font-semibold text-ink-900 dark:text-white">Choose the client’s Excel file</p>
        <p className="mt-1 text-[14px] muted">Myla reads every sheet that has a description and a quantity column.</p><Button className="mt-4" icon="Upload" onClick={() => picker.current?.click()}>Choose a file</Button></>}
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
