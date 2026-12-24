'use client';
/* A quotation's work, in sections. Short quotations open like a list; a BOQ
 * shows its bills on the left and one bill at a time on the right. */
import { useEffect, useRef, useState } from 'react';
import { Button, Card, ConfirmDialog, Icon } from './ui';
import ActionMenu from './ActionMenu';
import QuoteLineRows from './QuoteLineRows';
import type { QuoteLine } from '@/lib/quote-studio';
import { groupSections, round2, sellingRate } from '@/lib/quote-pricing';
import { addLine, addSection, moveSection, removeSection, renameSection, sectionNameProblem } from '@/lib/quote-lines';
import { money } from '@/lib/format';

const plain = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 0 });
const unpriced = (l: QuoteLine) => !!l.description.trim() && !(l.unitPrice > 0);
export const textLink = 'inline-flex min-h-11 items-center gap-2 text-[14px] font-semibold text-brand-800 hover:underline dark:text-brand-300 sm:min-h-9';

export default function QuoteSections({ org, lines, onChange, markup, currency, boq, recordId, disabled = false, extra, aside }: {
  org: string; lines: QuoteLine[]; onChange: (lines: QuoteLine[]) => void; markup: number; currency: string; boq: boolean; recordId?: string; disabled?: boolean;
  /** Other ways to add work, shown beside "Add a section". */ extra?: React.ReactNode;
  /** The price and terms. In a BOQ they sit under the bills, so the lines keep the full width. */ aside?: React.ReactNode;
}) {
  const groups = groupSections(lines);
  const names = groups.map(g => g.name);
  const [open, setOpen] = useState<Set<string>>(() => new Set(groups.length <= 2 ? names : names.slice(0, 1)));
  const [bill, setBill] = useState(names[0] ?? '');
  // The lines that had no price when the filter was turned on. A row must not vanish while its price is being typed.
  const [missingOnly, setMissingOnly] = useState<number[] | null>(null);
  const [naming, setNaming] = useState<{ from: string | null; value: string; error: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (naming) nameInput.current?.focus(); }, [naming?.from, !!naming]); // eslint-disable-line react-hooks/exhaustive-deps
  // The chosen bill can be renamed or removed.
  const shown = groups.find(g => g.name === bill) || groups[0];

  const priceOf = (g: typeof groups[number]) => round2(g.rows.reduce((t, r) => t + round2(r.line.qty * sellingRate(r.line, markup)), 0));
  const missingIn = (g: typeof groups[number]) => g.rows.filter(r => unpriced(r.line)).length;
  const title = (name: string) => name || (groups.length > 1 ? 'Other work' : 'Work');
  const toggle = (name: string) => setOpen(s => { const next = new Set(s); next.has(name) ? next.delete(name) : next.add(name); return next; });

  const saveName = () => {
    if (!naming) return;
    const error = sectionNameProblem(lines, naming.value, naming.from ?? undefined);
    if (error) { setNaming({ ...naming, error }); return; }
    const to = naming.value.trim();
    onChange(naming.from === null ? addSection(lines, to) : renameSection(lines, naming.from, to));
    setOpen(s => { const next = new Set(s); if (naming.from !== null) next.delete(naming.from); next.add(to); return next; });
    setBill(to); setNaming(null);
  };
  const nameForm = naming && <form className="flex flex-wrap items-start gap-2 p-4" onSubmit={e => { e.preventDefault(); saveName(); }}>
    <div className="min-w-[200px] flex-1"><input ref={nameInput} className="input text-[14px]" maxLength={120} value={naming.value} placeholder="Foundations" aria-label="Section name" aria-invalid={!!naming.error} onChange={e => setNaming({ ...naming, value: e.target.value, error: '' })}/>
      {naming.error && <p role="alert" className="mt-1 text-[13px] text-red-700 dark:text-red-300">{naming.error}</p>}</div>
    <Button type="submit" variant="primary">{naming.from === null ? 'Add section' : 'Save name'}</Button><Button onClick={() => setNaming(null)}>Cancel</Button>
  </form>;
  const menu = (name: string, at: number) => disabled ? null : <ActionMenu variant="ghost" label={`More for ${title(name)}`} title={title(name)} items={[
    { label: name ? 'Rename section' : 'Name this section', icon: 'Pencil', onSelect: () => setNaming({ from: name, value: name, error: '' }) },
    ...(at > 0 ? [{ label: 'Move up', icon: 'ChevronUp', onSelect: () => onChange(moveSection(lines, name, -1)) }] : []),
    ...(at < groups.length - 1 ? [{ label: 'Move down', icon: 'ChevronDown', onSelect: () => onChange(moveSection(lines, name, 1)) }] : []),
    { label: 'Remove section', icon: 'Trash2', danger: true, onSelect: () => setRemoving(name) },
  ]}/>;
  const adders = !disabled && <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
    <button type="button" className={textLink} onClick={() => setNaming({ from: null, value: '', error: '' })}><Icon name="Plus" size={16}/>Add a section</button>{extra}</div>;
  const confirm = <ConfirmDialog open={removing !== null} onClose={() => setRemoving(null)} title={`Remove “${title(removing || '')}”?`}
    description={`This removes the section and its ${groups.find(g => g.name === removing)?.rows.length || 0} lines from the quotation.`} confirmLabel="Remove section"
    onConfirm={() => { onChange(removeSection(lines, removing!)); setRemoving(null); }}/>;

  if (boq && shown) {
    const missing = missingIn(shown), rows = missingOnly ? shown.rows.filter(r => missingOnly.includes(r.index)) : shown.rows, at = names.indexOf(shown.name);
    return <div className="space-y-3">
      <div className="grid gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
        <div className="lg:hidden"><label className="label" htmlFor="quote-bill">Bill</label><select id="quote-bill" className="select" value={shown.name} onChange={e => { setBill(e.target.value); setMissingOnly(null); }}>
          {groups.map((g, i) => <option key={g.name} value={g.name}>{i + 1}. {title(g.name)}{missingIn(g) ? ` (${missingIn(g)} without a price)` : ''}</option>)}</select></div>
        <div className="contents lg:block lg:space-y-4"><Card className="hidden p-2 lg:block"><nav aria-label="Bills"><ul>{groups.map((g, i) => <li key={g.name}><button type="button" aria-current={g.name === shown.name ? 'true' : undefined} onClick={() => { setBill(g.name); setMissingOnly(null); }}
          className={`flex w-full items-start gap-3 rounded-md px-3 py-2.5 text-left text-[14px] ${g.name === shown.name ? 'bg-slate-100 dark:bg-ink-800' : 'hover:bg-slate-50 dark:hover:bg-ink-800/60'}`}>
          <span className="w-4 shrink-0 muted">{i + 1}</span><span className="min-w-0 flex-1 break-words font-medium">{title(g.name)}{missingIn(g) > 0 && <span className="block text-[13px] font-normal text-brand-800 dark:text-brand-300">{missingIn(g)} without a price</span>}</span>
          <span className="shrink-0 tabular-nums">{plain(priceOf(g))}</span></button></li>)}</ul></nav></Card>{aside && <div className="order-last lg:order-none">{aside}</div>}</div>
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-2"><h2 className="mr-auto min-w-0 break-words text-lg font-semibold text-ink-900 dark:text-white">{at + 1} {title(shown.name)}</h2>
            {(missing > 0 || missingOnly) && <Button icon="SlidersHorizontal" aria-pressed={!!missingOnly} onClick={() => setMissingOnly(v => v ? null : shown.rows.filter(r => unpriced(r.line)).map(r => r.index))}>{missingOnly ? 'Show every line' : `Without a price ${missing}`}</Button>}{menu(shown.name, at)}</div>
          <Card className="px-3 py-3 sm:px-4">{naming && naming.from !== null ? nameForm : null}
            <QuoteLineRows key={shown.name} org={org} rows={rows} lines={lines} onChange={next => { if (next.length !== lines.length) setMissingOnly(null); onChange(next); }} markup={markup} currency={currency} sections={names} boq recordId={recordId} disabled={disabled}/>
            {!disabled && !missingOnly && <button type="button" className={`${textLink} mt-1`} onClick={() => onChange(addLine(lines, shown.name))}><Icon name="Plus" size={16}/>Add a line</button>}</Card>
          {naming?.from === null && <Card className="mt-3">{nameForm}</Card>}<div className="mt-3">{adders}</div>
        </div>
      </div>{confirm}
    </div>;
  }

  return <div className="space-y-2">
    <Card className="divide-y divider">
      {groups.map((g, i) => {
        const isOpen = open.has(g.name), count = g.rows.length, missing = missingIn(g), id = `section-${i}`;
        return <section key={g.name} aria-label={title(g.name)}>
          {naming?.from === g.name ? nameForm : <div className="flex items-center gap-1 pr-2">
            <button type="button" aria-expanded={isOpen} aria-controls={id} onClick={() => toggle(g.name)} className="flex min-h-14 min-w-0 flex-1 flex-wrap items-center gap-x-3 px-4 py-3 text-left">
              <Icon name={isOpen ? 'ChevronDown' : 'ChevronRight'} size={17} className="shrink-0 muted"/><span className="min-w-0 break-words text-[15px] font-semibold text-ink-900 dark:text-white">{title(g.name)}</span>
              <span className="text-[13px] muted">{count} {count === 1 ? 'line' : 'lines'}</span>{missing > 0 && <span className="text-[13px] text-brand-800 dark:text-brand-300">{missing} without a price</span>}
              <span className="ml-auto text-[15px] font-semibold tabular-nums">{money(priceOf(g), currency)}</span></button>{menu(g.name, i)}</div>}
          {isOpen && <div id={id} className="px-4 pb-3">
            <QuoteLineRows org={org} rows={g.rows} lines={lines} onChange={onChange} markup={markup} currency={currency} sections={names} recordId={recordId} disabled={disabled}/>
            {!disabled && <button type="button" className={`${textLink} mt-1`} onClick={() => onChange(addLine(lines, g.name))}><Icon name="Plus" size={16}/>Add a line</button>}
          </div>}
        </section>;
      })}
      {!groups.length && naming?.from !== null && <p className="p-6 text-center text-[14px] muted">No work yet. Add a section to start.</p>}
      {naming?.from === null && nameForm}
    </Card>
    {adders}{confirm}
  </div>;
}
