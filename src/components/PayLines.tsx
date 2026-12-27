'use client';
/* The pay for one period, one line per person. PAYE, NSSA and other deductions are typed in. */
import { useState } from 'react';
import { Button, Icon } from './ui';
import { apiGet, orgApi } from '@/lib/client';
import { userMessage } from '@/lib/user-message';
import { editableLines, type DocLine } from '@/lib/financial';
import { deductionOf, netOf, payLine, staffLines } from '@/lib/payslip';
import { basisOf, type PaySettings } from '@/lib/pay-settings';
import { round2 } from '@/lib/round';

const m = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const CELL = 'input h-9 px-2 text-right text-[13px] tabular-nums';

export default function PayLines({ value, onChange, currency, staffOrg, pay, start, end, timeSheets = 'none' }: {
  value: any; onChange: (lines: DocLine[]) => void; currency: string;
  /** Set when the person may open staff records. */ staffOrg?: string;
  pay: PaySettings; start?: string; end?: string;
  /** Which time sheets this person can open: hourly pay is counted from them. */ timeSheets?: 'all' | 'some' | 'none';
}) {
  const lines = editableLines(value);
  const [busy, setBusy] = useState(false), [note, setNote] = useState('');
  const update = (i: number, patch: { description?: string; gross?: number; deduction?: number }) => onChange(lines.map((l, j) => {
    const gross = i === j && patch.gross !== undefined ? patch.gross : l.total;
    const mine = i === j ? patch : {};
    return { ...l, description: mine.description ?? l.description, detail: mine.gross !== undefined ? '' : l.detail, qty: 1, unitPrice: gross, total: round2(gross), deduction: mine.deduction ?? deductionOf(l) };
  }));
  async function addStaff() {
    if (!staffOrg) return;
    setBusy(true); setNote('');
    try {
      const { rows }: any = await apiGet(orgApi(staffOrg, 'records/employees?all=1'));
      const needsHours = (rows || []).some((r: any) => basisOf(r) === 'HOURLY');
      const sheets: any = needsHours && start && end && timeSheets !== 'none' ? await apiGet(orgApi(staffOrg, 'records/timesheets?all=1')) : null;
      const next = staffLines(lines, rows || [], currency, { pay, start, end, sheets: sheets?.rows || [] });
      if (next.needsDates) { setNote('Enter when the period starts and ends first. Weekly and hourly pay depend on it.'); return; }
      if (next.added) onChange(next.lines);
      const unpaid = next.lines.filter(l => !(l.total > 0)).length - next.noHours;
      setNote([!next.added && !next.notDue && 'Everyone is on the list already.', unpaid > 0 && `${unpaid} ${unpaid === 1 ? 'person has' : 'people have'} no pay on their staff record. Type it in.`,
        next.noHours > 0 && (timeSheets === 'none' ? `You cannot open time sheets, so type the pay for ${next.noHours} hourly ${next.noHours === 1 ? 'person' : 'people'}.` : `${next.noHours} hourly ${next.noHours === 1 ? 'person has' : 'people have'} no approved time sheets starting in this period.`),
        next.hourly > next.noHours && timeSheets === 'some' && 'Hours come only from the time sheets you can open, so check them with the owner.',
        next.notDue > 0 && `${next.notDue} paid monthly ${next.notDue === 1 ? 'was' : 'were'} left out, because this period is shorter than a month.`,
        next.otherCurrency > 0 && `${next.otherCurrency} paid in another currency ${next.otherCurrency === 1 ? 'was' : 'were'} left out. Make a separate period for them.`].filter(Boolean).join(' '));
    } catch (e: any) { setNote(userMessage(e, 'The staff list could not be opened. Please try again.')); }
    finally { setBusy(false); }
  }
  const gross = round2(lines.reduce((t, l) => t + l.total, 0)), off = round2(lines.reduce((t, l) => t + deductionOf(l), 0));
  return <div className="space-y-2.5">
    <div className="overflow-hidden rounded-lg border divider">
      <table className="block w-full text-[13px] sm:table sm:table-fixed">
        <thead className="hidden sm:table-header-group"><tr className="border-b divider">
          <th className="px-3 py-2.5 text-left font-medium muted">Person</th>
          {['Gross pay', 'Deductions', 'Take-home'].map(h => <th key={h} className="w-[100px] px-1.5 py-2.5 text-right font-medium muted">{h}</th>)}
          <th className="w-10"><span className="sr-only">Remove</span></th>
        </tr></thead>
        <tbody className="block divide-y divider sm:table-row-group">
          {lines.map((l, i) => <tr key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_40px] items-end gap-x-2 px-3 py-3 sm:table-row sm:p-0">
            <td className="col-span-4 pb-2 sm:px-2 sm:py-2"><input className="input h-9 px-2 text-[13px]" value={l.description} onChange={e => update(i, { description: e.target.value })} placeholder="Name" aria-label={`Person ${i + 1} name`}/>{l.detail && <p className="caption mt-1 px-2">{l.detail}</p>}</td>
            <td className="sm:px-1.5 sm:py-2"><span className="mb-1 block text-xs muted sm:hidden">Gross pay</span><input className={CELL} type="number" min="0" step="any" placeholder="0" value={l.total || ''} onChange={e => update(i, { gross: Number(e.target.value) || 0 })} aria-label={`Person ${i + 1} gross pay`}/></td>
            <td className="sm:px-1.5 sm:py-2"><span className="mb-1 block text-xs muted sm:hidden">Deductions</span><input className={CELL} type="number" min="0" step="any" placeholder="0" value={deductionOf(l) || ''} onChange={e => update(i, { deduction: Number(e.target.value) || 0 })} aria-label={`Person ${i + 1} deductions`}/></td>
            <td className={`self-center text-right font-medium tabular-nums sm:px-1.5 ${netOf(l) < 0 ? 'text-red-700 dark:text-red-300' : ''}`}><span className="mb-1 block text-xs font-normal muted sm:hidden">Take-home</span>{m(netOf(l))}</td>
            <td className="col-start-4 text-right sm:px-1"><button type="button" title="Remove" aria-label={`Remove person ${i + 1}`} className="rounded p-2 muted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10" onClick={() => onChange(lines.filter((_, j) => j !== i))}><Icon name="Trash2" size={14}/></button></td>
          </tr>)}
          {!lines.length && <tr className="block sm:table-row"><td colSpan={5} className="block px-3 py-5 text-center muted sm:table-cell">Add each person to give them a payslip.</td></tr>}
        </tbody>
      </table>
    </div>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex flex-wrap gap-1">{staffOrg && <Button type="button" size="sm" icon="UsersRound" loading={busy} onClick={() => void addStaff()}>Add all staff</Button>}<Button type="button" size="sm" variant="ghost" icon="Plus" onClick={() => onChange([...lines, payLine()])}>Add a person</Button></div>
      {lines.length > 0 && <div className="space-y-1 text-right text-[13px] tabular-nums"><p className="muted">Gross {m(gross)}</p><p className="muted">Deductions {m(off)}</p><p className="text-[15px] font-semibold">Take-home {currency} {m(round2(gross - off))}</p></div>}
    </div>
    {note && <p role="status" className="text-[13px]">{note}</p>}
    <p className="caption">Myla does not work out PAYE or NSSA. Type in each person’s deductions from your own tables.</p>
  </div>;
}
