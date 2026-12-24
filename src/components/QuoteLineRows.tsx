'use client';
/* The lines of one section, as a table on a computer and as short cards on a
 * phone. Used by both the quotation and the BOQ layout. */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Icon } from './ui';
import ActionMenu, { type MenuAction } from './ActionMenu';
import { LINE_CATEGORIES, normaliseLines, type BuildUp } from '@/lib/financial';
import type { QuoteLine } from '@/lib/quote-studio';
import { round2, sellingRate } from '@/lib/quote-pricing';
import { copyLine, moveLine, moveToSection, removeLine, updateLine } from '@/lib/quote-lines';
import { apiGet, orgApi } from '@/lib/client';
import { date, money } from '@/lib/format';

const fmt = (v: number, max = 2) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: max });
const field = 'input px-2 text-[14px] sm:h-9';
const PARTS = [['materials', 'Materials'], ['labour', 'Labour'], ['plant', 'Plant'], ['subcontract', 'Subcontractor']] as const;

export default function QuoteLineRows({ org, rows, lines, onChange, markup, currency, sections, boq = false, recordId, disabled = false }: {
  org: string; rows: { line: QuoteLine; index: number }[]; lines: QuoteLine[]; onChange: (lines: QuoteLine[]) => void;
  markup: number; currency: string; sections: string[]; boq?: boolean; recordId?: string; disabled?: boolean;
}) {
  const [noted, setNoted] = useState<number | null>(null);
  const [working, setWorking] = useState<number | null>(null);
  const set = (i: number, patch: Partial<QuoteLine>) => onChange(updateLine(lines, i, patch));
  const close = () => { setNoted(null); setWorking(null); };

  const menu = (l: QuoteLine, i: number, n: number): MenuAction[] => [
    { label: l.buildUp ? 'Change how it is priced' : 'Work out the unit cost', icon: 'Calculator', onSelect: () => setWorking(i) },
    { label: l.detail ? 'Edit note' : 'Add a note', icon: 'FileText', onSelect: () => setNoted(i) },
    { label: 'Cost type', icon: 'PieChart', items: LINE_CATEGORIES.map(c => ({ label: c.label, checked: l.category === c.id, onSelect: () => set(i, { category: c.id }) })) },
    { label: l.provisional ? 'Not a provisional sum' : 'Provisional sum, no markup', icon: 'Lock', onSelect: () => set(i, { provisional: l.provisional ? undefined : true }) },
    ...(sections.length > 1 ? [{ label: 'Move to a section', icon: 'ArrowRight', items: sections.map(s => ({ label: s || 'Other work', checked: s === (l.section || ''), onSelect: () => { close(); onChange(moveToSection(lines, i, s)); } })) }] : []),
    ...(n > 0 ? [{ label: 'Move up', icon: 'ChevronUp', onSelect: () => { close(); onChange(moveLine(lines, i, -1)); } }] : []),
    ...(n < rows.length - 1 ? [{ label: 'Move down', icon: 'ChevronDown', onSelect: () => { close(); onChange(moveLine(lines, i, 1)); } }] : []),
    { label: 'Duplicate', icon: 'Copy', onSelect: () => { close(); onChange(copyLine(lines, i)); } },
    { label: 'Remove line', icon: 'Trash2', danger: true, onSelect: () => { close(); onChange(removeLine(lines, i)); } },
  ];

  const head = 'px-1.5 pb-2 font-medium muted';
  return <fieldset disabled={disabled} className="min-w-0">
    <table className="block w-full text-[14px] md:table md:table-fixed">
      <thead className="hidden md:table-header-group"><tr className="border-b divider">
        {boq && <th scope="col" className={`${head} w-[58px] text-left`}>Item</th>}
        <th scope="col" className={`${head} text-left`}>{boq ? 'Description' : 'Work'}</th>
        <th scope="col" className={`${head} w-[84px] text-right`}>Qty</th>
        <th scope="col" className={`${head} w-[76px] text-left`}>Unit</th>
        <th scope="col" className={`${head} w-[108px] text-right`}>Unit cost</th>
        {boq && <th scope="col" className={`${head} w-[88px] text-right`}>Rate</th>}
        <th scope="col" className={`${head} w-[104px] text-right`}>{boq ? 'Amount' : 'Price'}</th>
        <th scope="col" className="w-11"><span className="sr-only">More</span></th>
      </tr></thead>
      <tbody className="block divide-y divider md:table-row-group">
        {rows.map(({ line: l, index: i }, n) => {
          const rate = sellingRate(l, markup), price = round2(l.qty * rate), named = l.description || `line ${n + 1}`, missing = !!l.description && !(l.unitPrice > 0);
          return <tr key={i} className="grid grid-cols-[1fr_1fr_1.3fr_44px] items-end gap-x-2 gap-y-2 py-3 align-top md:table-row md:py-0">
            {boq && <td className="col-span-4 -mb-1 text-[13px] font-semibold md:px-1.5 md:py-4 md:text-[14px]">{l.itemNo || n + 1}</td>}
            <td className="col-span-4 md:px-1.5 md:py-2">
              {boq && l.source
                ? <p className="break-words md:py-2">{l.description}</p>
                : <input className={`${field} font-medium`} value={l.description} maxLength={500} onChange={e => set(i, { description: e.target.value })} placeholder="Describe the work" aria-label={`Work, line ${n + 1}`}/>}
              {noted === i ? <input autoFocus className={`${field} mt-1.5`} value={l.detail} maxLength={500} onChange={e => set(i, { detail: e.target.value })} onBlur={() => setNoted(null)} placeholder="Note for the client" aria-label={`Note, ${named}`}/>
                : l.detail && <button type="button" className="mt-1 block max-w-full truncate px-0.5 text-left text-[13px] muted hover:underline" onClick={() => setNoted(i)}>{l.detail}</button>}
              {l.provisional && <p className="mt-1 px-0.5 text-[13px] muted">Provisional sum, no markup</p>}
            </td>
            <td className="md:px-1.5 md:py-2"><span className="mb-1 block text-[13px] muted md:hidden">Qty</span>
              <input className={`${field} text-right tabular-nums`} type="number" inputMode="decimal" min="0" step="any" value={l.qty || ''} placeholder="0" onChange={e => set(i, { qty: Number(e.target.value) })} aria-label={`Quantity, ${named}`}/></td>
            <td className="md:px-1.5 md:py-2"><span className="mb-1 block text-[13px] muted md:hidden">Unit</span>
              <input className={field} value={l.unit || ''} maxLength={20} onChange={e => set(i, { unit: e.target.value })} aria-label={`Unit, ${named}`}/></td>
            <td className="md:px-1.5 md:py-2"><span className="mb-1 block text-[13px] muted md:hidden">Unit cost</span>
              <input className={`${field} text-right tabular-nums ${missing ? '!border-amber-500 !bg-amber-50 dark:!bg-amber-500/10' : ''}`} type="number" inputMode="decimal" min="0" step="any" value={l.unitPrice || ''}
                placeholder={missing ? 'Add cost' : '0.00'} onChange={e => set(i, { unitPrice: Number(e.target.value) })} aria-label={`Unit cost, ${named}`}/></td>
            {boq && <td className="hidden px-1.5 py-4 text-right tabular-nums md:table-cell">{rate ? fmt(rate, 4) : ''}</td>}
            <td className="col-span-3 row-start-auto text-[14px] font-semibold tabular-nums md:px-1.5 md:py-4 md:text-right"><span className="font-normal muted md:hidden">{boq ? 'Amount ' : 'Price '}</span>{missing && !price ? <span className="font-normal muted">No price</span> : fmt(price)}</td>
            <td className="col-start-4 justify-self-end md:py-2 md:text-right">{!disabled && <ActionMenu variant="ghost" label={`More for ${named}`} title={l.description || undefined} items={menu(l, i, n)}/>}</td>
          </tr>;
        })}
      </tbody>
    </table>
    {working !== null && lines[working] && <RateWorking key={working} org={org} line={lines[working]} currency={currency} recordId={recordId}
      onChange={buildUp => set(working, { buildUp })} onUse={unitPrice => set(working, { unitPrice, buildUp: undefined })} onClose={() => setWorking(null)}/>}
  </fieldset>;
}

/** What makes up one unit cost, and what it cost last time. */
function RateWorking({ org, line, currency, recordId, onChange, onUse, onClose }: {
  org: string; line: QuoteLine; currency: string; recordId?: string; onChange: (b: BuildUp) => void; onUse: (v: number) => void; onClose: () => void;
}) {
  const parts: BuildUp = line.buildUp || (line.unitPrice ? { [line.category === 'overheads' ? 'materials' : line.category]: line.unitPrice } : {});
  const same = (v: unknown) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const { data } = useQuery<any>({ queryKey: ['earlier-rates', org], queryFn: () => apiGet(orgApi(org, 'records/estimates?pageSize=50')), staleTime: 300_000 });
  let last: { rate: number; when: string; where: string } | null = null;
  for (const q of data?.rows || []) {
    if (q.id === recordId || String(q.currency || 'USD') !== currency) continue;
    const hit = normaliseLines(q.items).find(x => same(x.description) === same(line.description) && same(x.unit) === same(line.unit) && x.unitPrice > 0);
    if (hit && line.description) { last = { rate: hit.unitPrice, when: q.submittedDate || q.createdAt, where: q.name || q.number }; break; }
  }
  return <section aria-label={`How ${line.description || 'this line'} is priced`} className="my-3 rounded-lg border divider p-4">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0"><h3 className="text-[15px] font-semibold text-ink-900 dark:text-white">How “{line.description || 'this line'}” is priced</h3>
        <p className="mt-1 text-[13px] muted">For one {line.unit || 'unit'}. Only your company sees this.</p>
        {last && <p className="mt-1 text-[13px] muted">Last used: {money(last.rate, currency)} on {last.where}, {date(last.when)}. <button type="button" className="font-semibold text-brand-800 hover:underline dark:text-brand-300" onClick={() => onUse(last!.rate)}>Use it</button></p>}</div>
      <button type="button" aria-label="Close" className="rounded-md p-2 muted hover:bg-slate-100 dark:hover:bg-ink-800" onClick={onClose}><Icon name="X" size={16}/></button>
    </div>
    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">{PARTS.map(([key, label]) => <label key={key} className="text-[13px]"><span className="mb-1 block muted">{label}</span>
      <input className={`${field} text-right tabular-nums`} type="number" inputMode="decimal" min="0" step="any" placeholder="0.00" value={parts[key] || ''} onChange={e => onChange({ ...parts, [key]: Math.max(0, Number(e.target.value) || 0) })}/></label>)}</div>
    <div className="mt-3 flex items-center justify-between gap-3 border-t divider pt-3"><p className="text-[15px] font-semibold tabular-nums">Unit cost {money(line.unitPrice, currency)}</p><Button size="sm" onClick={onClose}>Done</Button></div>
  </section>;
}
