/* A client document on the screen. Wide screens show the A4 pages exactly as
 * they print; phones show the same document as a list that opens by section. */
import localFont from 'next/font/local';
import { amount, quantity, rate, type DocumentModel } from '@/lib/document-model';
import { PAGE, type Mark } from '@/lib/document-layout';
import { Icon } from './ui';

// The very files the PDF is drawn with, so every line ends in the same place.
const paper = localFont({ src: [{ path: '../app/fonts/document-regular.ttf', weight: '400' }, { path: '../app/fonts/document-bold.ttf', weight: '700' }], preload: false, display: 'swap' });

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r = (v: number) => Math.round(v * 100) / 100;
/** Built as text because a long bill of quantities has tens of thousands of marks. Everything typed by a person goes through esc. */
function drawing(marks: Mark[], logo: string): string {
  return marks.map(m => m.t === 'text' ? `<text x="${r(m.end ?? m.x)}" y="${r(m.y)}"${m.end ? ' text-anchor="end"' : ''} font-size="${m.size}"${m.bold ? ' font-weight="700"' : ''} fill="${m.color}">${esc(m.s)}</text>`
    : m.t === 'box' ? `<rect x="${r(m.x)}" y="${r(m.y)}" width="${r(m.w)}" height="${r(m.h)}" fill="${m.color}"/>`
    : `<image x="${r(m.x)}" y="${r(m.y)}" width="${r(m.w)}" height="${r(m.h)}" href="${esc(logo)}"/>`).join('');
}

export function DocumentSheets({ doc, pages, className = '' }: { doc: DocumentModel; pages: Mark[][]; className?: string }) {
  return <div className={`document-sheets ${paper.className} flex-col items-center gap-6 ${className}`} data-testid="document-sheets">
    {pages.map((marks, i) => <svg key={i} viewBox={`0 0 ${PAGE.w} ${PAGE.h}`} role="group" aria-label={`Page ${i + 1} of ${pages.length}`}
      className="document-sheet h-auto w-full max-w-[794px] rounded-[3px] bg-white shadow-[0_1px_3px_rgba(3,32,63,.14),0_12px_32px_-18px_rgba(3,32,63,.3)]"
      dangerouslySetInnerHTML={{ __html: drawing(marks, doc.company.logoDataUrl) }}/>)}
  </div>;
}

export function DocumentList({ doc, className = '' }: { doc: DocumentModel; className?: string }) {
  const sections: { name: string; amount: number | null; lines: { line: DocumentModel['rows'][number] & { kind: 'line' } }[] }[] = [];
  for (const row of doc.rows) {
    if (row.kind === 'heading') sections.push({ name: row.text, amount: row.amount, lines: [] });
    else { if (!sections.length) sections.push({ name: '', amount: null, lines: [] }); sections[sections.length - 1].lines.push({ line: row }); }
  }
  const [party, ...facts] = doc.facts, total = facts.pop();
  const lines = (s: typeof sections[number]) => <ul className="space-y-2.5 pb-3.5 text-[14px]">{s.lines.map(({ line }, i) => <li key={i} className="flex justify-between gap-3">
    <span className="min-w-0 break-words">{line.line.description}{line.line.detail && <span className="block text-[13px] muted">{line.line.detail}</span>}
      <span className="block text-[13px] muted">{quantity(line.line.qty)} {line.line.unit || ''}{line.priced ? ` at ${rate(line.line.unitPrice)}` : ''}</span></span>
    {line.priced && <span className="shrink-0 tabular-nums">{amount(line.line.total)}</span>}</li>)}</ul>;
  const block = 'group border-t divider', summary = 'flex min-h-12 cursor-pointer list-none items-center gap-2 py-2 text-[15px] font-semibold text-ink-900 [&::-webkit-details-marker]:hidden dark:text-white';
  const arrow = <Icon name="ChevronRight" size={16} className="shrink-0 muted transition-transform group-open:rotate-90"/>;
  const more = (title: string, rows: { label: string; text: string }[]) => rows.length > 0 && <details className={block}><summary className={summary}>{arrow}{title}</summary>
    <dl className="space-y-3 pb-3.5 pl-6 text-[14px]">{rows.map((t, i) => <div key={i}><dt className="font-semibold">{t.label}</dt><dd className="mt-0.5 whitespace-pre-wrap break-words muted">{t.text}</dd></div>)}</dl></details>;
  return <article data-testid="document-list" className={`card p-4 ${className}`}>
    <div className="flex items-center gap-3">
      {doc.company.logoDataUrl ? <img src={doc.company.logoDataUrl} alt="" className="max-h-10 max-w-24 object-contain"/> : <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-ink-900 font-bold text-white dark:bg-ink-700">{doc.initials}</span>}
      <div className="min-w-0"><p className="break-words text-[15px] font-semibold text-ink-900 dark:text-white">{doc.company.displayName}</p><p className="text-[13px] muted">{[doc.kind, doc.number, doc.mark].filter(Boolean).join(' · ')}</p></div>
    </div>
    {total && <div className="mt-4"><p className="text-[14px] muted">{total.label}</p><p className="break-words text-[27px] font-bold leading-tight tracking-tight tabular-nums text-ink-900 dark:text-white">{total.value}</p></div>}
    <dl className="mb-4 mt-2 space-y-0.5 text-[14px] muted">{[party, ...facts].map(f => <div key={f.label} className="flex flex-wrap gap-x-1.5"><dt>{f.label}</dt><dd className="font-medium text-ink-800 dark:text-slate-200">{f.value}</dd></div>)}</dl>
    {sections.map((s, i) => s.name ? <details key={i} className={block}><summary className={summary}>{arrow}<span className="min-w-0 flex-1 break-words">{s.name}</span>{s.amount !== null && <span className="tabular-nums">{amount(s.amount)}</span>}</summary><div className="pl-6">{lines(s)}</div></details>
      : <div key={i} className="border-t divider pt-3.5">{lines(s)}</div>)}
    <dl className="space-y-1.5 border-t divider py-3.5 text-[14px]">{doc.totals.map(t => <div key={t.label} className={`flex justify-between gap-3 ${t.kind === 'total' ? 'text-[16px] font-semibold text-ink-900 dark:text-white' : 'muted'}`}><dt>{t.label}</dt><dd className="tabular-nums">{t.value}</dd></div>)}
      {doc.reporting && <p className="text-[13px] muted">{doc.reporting}</p>}</dl>
    {more('Details', doc.more.map(f => ({ label: f.label, text: f.value })))}{more('Terms', doc.terms)}
  </article>;
}

export function DocumentProblemNote({ error, errors }: { error: string; errors?: Record<string, string> }) {
  return <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-[14px] text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">
    {errors ? <><p className="font-semibold">Complete these details to see the document</p><ul className="mt-1.5 list-disc space-y-0.5 pl-5">{Object.entries(errors).map(([k, v]) => <li key={k}>{v}</li>)}</ul></> : error}</div>;
}
