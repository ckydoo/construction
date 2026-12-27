'use client';
import { useState } from 'react';
import { Button, Icon } from './ui';
import SearchSelect from './SearchSelect';
import { round2 } from '@/lib/round';
import type { DocLine } from '@/lib/financial';
import { editableLines } from '@/lib/financial';

const m = (n: number) => round2(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function LineItemsEditor({
  value, onChange, currency = 'USD', vatPct = 0, markupPct = 0, showTax = false, delivery = false, stockOrg,
}: {
  value: any; onChange: (lines: DocLine[]) => void;
  /** Delivery notes count goods, so prices are left out unless a line already has one. */
  delivery?: boolean;
  /** Set when the person may add delivered lines to stock. */
  stockOrg?: string;
  showTax?: boolean; currency?: string; vatPct?: number; markupPct?: number;
}) {
  const lines = editableLines(value);
  const update = (i: number, patch: Partial<DocLine>) => {
    const next = lines.map((l, j) => i === j ? { ...l, ...patch } : l);
    onChange(next.map(l => ({ ...l, total: round2(l.qty * l.unitPrice) })));
  };
  const remove = (i: number) => onChange(lines.filter((_, j) => j !== i));
  const add = () => onChange([...lines, { description: '', detail: '', qty: 1, unitPrice: 0, total: 0 }]);
  const priced = !delivery || lines.some(l => l.unitPrice || l.total);
  const subtotal = lines.reduce((sum, l) => sum + l.total, 0);
  const tax = subtotal * (Number(vatPct) || 0) / 100;
  const markup = subtotal * (Number(markupPct) || 0) / 100;
  const total = subtotal + tax + markup;
  // Unit and note stay out of the way until a line needs them.
  const [opened, setOpened] = useState<Set<number>>(new Set());
  const num = 'input h-9 px-2 text-right text-[13px] tabular-nums';
  return <div className="space-y-2.5">
    <div className="overflow-hidden rounded-lg border divider">
      <table className="block w-full text-[13px] sm:table sm:table-fixed">
        <thead className="hidden sm:table-header-group"><tr className="border-b divider">
          <th className="px-3 py-2.5 text-left font-medium muted">Item</th>
          <th className="w-[76px] px-1.5 py-2.5 text-right font-medium muted">Qty</th>
          {priced && <><th className="w-[104px] px-1.5 py-2.5 text-right font-medium muted">Price</th>
          <th className="w-[92px] px-1.5 py-2.5 text-right font-medium muted">Amount</th></>}
          <th className="w-10"><span className="sr-only">Remove</span></th>
        </tr></thead>
        <tbody className="block divide-y divider sm:table-row-group">
          {lines.map((l, i) => {
            const extra = delivery || opened.has(i) || !!l.detail || !!l.unit;
            return <tr key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_40px] items-end gap-x-2 px-3 py-3 align-top sm:table-row sm:p-0">
            <td className="col-span-4 pb-2 sm:px-2 sm:py-2">
              <input className="input h-9 px-2 text-[13px]" value={l.description} onChange={e => update(i, { description: e.target.value })} placeholder="Work or material" aria-label={`Line ${i + 1} item`}/>
              {extra ? <div className="mt-1.5 flex gap-1.5">
                <input className="input h-9 !w-24 shrink-0 px-2 text-[13px]" value={l.unit || ''} onChange={e => update(i, { unit: e.target.value })} placeholder="Unit" aria-label={`Line ${i + 1} unit of measure`}/>
                <input className="input h-9 min-w-0 flex-1 px-2 text-[13px]" value={l.detail} onChange={e => update(i, { detail: e.target.value })} placeholder="Note (optional)" aria-label={`Line ${i + 1} note`}/>
              </div> : <button type="button" className="mt-1 px-0.5 text-xs muted hover:underline" onClick={() => setOpened(s => new Set(s).add(i))}>Add unit or note</button>}
              {stockOrg && <SearchSelect className="mt-1.5" org={stockOrg} resource="inventory" value={l.stockItemId || ''} label={`Line ${i + 1} stock item`}
                placeholder="Stock item (optional)" onChange={v => update(i, { stockItemId: v || undefined })}/>}
            </td>
            <td className="sm:px-1.5 sm:py-2"><span className="mb-1 block text-xs muted sm:hidden">Qty</span><input className={num} type="number" min="0" step="any" value={l.qty} onChange={e => update(i, { qty: Number(e.target.value) || 0 })} aria-label={`Line ${i + 1} quantity`}/></td>
            {priced && <><td className="sm:px-1.5 sm:py-2"><span className="mb-1 block text-xs muted sm:hidden">Price</span><input className={num} type="number" min="0" step="any" value={l.unitPrice || ''} placeholder="0" onChange={e => update(i, { unitPrice: Number(e.target.value) || 0 })} aria-label={`Line ${i + 1} unit price`}/></td>
            <td className="self-center text-right font-medium tabular-nums sm:px-1.5 sm:pt-4"><span className="mb-1 block text-xs font-normal muted sm:hidden">Amount</span>{m(l.total)}</td></>}
            <td className="col-start-4 text-right sm:px-1 sm:py-2.5"><button type="button" title="Remove line" aria-label={`Remove line ${i + 1}`} className="rounded p-2 muted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10" onClick={() => { setOpened(new Set()); remove(i); }}><Icon name="Trash2" size={15}/></button></td>
          </tr>; })}
          {!lines.length&&<tr className="block sm:table-row"><td colSpan={5} className="block px-3 py-5 text-center muted sm:table-cell">{delivery ? 'Add a line for each item that arrived.' : 'Add a line for each item of work or material.'}</td></tr>}
        </tbody>
      </table>
    </div>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <Button type="button" size="sm" variant="ghost" icon="Plus" onClick={add}>Add a line</Button>
      {priced && <div className="space-y-1 text-right text-[13px] tabular-nums">
        {(markup > 0 || (showTax && tax > 0)) && <p className="muted">Subtotal {m(subtotal)}</p>}
        {showTax && tax > 0&&<p className="muted">VAT ({Number(vatPct) || 0}%) {m(tax)}</p>}
        {markup > 0&&<p className="muted">Markup ({Number(markupPct) || 0}%) {m(markup)}</p>}
        <p className="text-[15px] font-semibold">Total {currency} {m(total)}</p>
      </div>}
    </div>
    {delivery && <p className="caption">Use the same item names as the order, so Myla can tell what is still to come. {stockOrg && 'Lines with a stock item are added to stock when the delivery is received.'}</p>}
  </div>;
}
