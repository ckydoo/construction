'use client';
/* The tender was won. The agreed terms are checked once, then the job, contract,
 * budget and deposit invoice are set up from the priced lines. */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, Field } from './ui';
import { useToast } from './Providers';
import { apiSend, orgApi } from '@/lib/client';
import { money } from '@/lib/format';
import { localDay } from '@/lib/quote-studio';
import { userMessage } from '@/lib/user-message';

export default function TenderAwarded({ org, tender, uses, onCancel }: { org: string; tender: any; /** The sections this company has switched on. */ uses: (resource: string) => boolean; onCancel: () => void }) {
  const router = useRouter(), qc = useQueryClient(), toast = useToast();
  const text = (v: unknown) => v == null ? '' : String(v);
  const [f, setF] = useState({ depositPct: text(tender.depositPct), retentionPct: text(tender.retentionPct), defectsPeriod: text(tender.defectsPeriod), startDate: localDay(), endDate: '' });
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const set = (patch: Partial<typeof f>) => { setF(x => ({ ...x, ...patch })); setProblem(''); };
  const value = Number(tender.bidValue) || 0, deposit = Math.round(value * (Number(f.depositPct) || 0)) / 100, m = (v: number) => money(v, tender.currency || 'USD');
  async function start() {
    setBusy(true); setProblem('');
    try {
      const r: any = await apiSend(orgApi(org, `records/bids/${tender.id}/convert`), 'POST', { to: 'tender-to-job', deal: { ...f, depositPct: Number(f.depositPct) || 0, retentionPct: Number(f.retentionPct) || 0 } });
      void qc.invalidateQueries();
      if (r.missed?.length) toast.push({ tone: 'error', title: 'Job started, with something left to do', description: `The ${r.missed.join(' and ')} could not be set up. Add ${r.missed.length > 1 ? 'them' : 'it'} from the job page, or ask someone who manages finances.` });
      else toast.push({ tone: 'success', title: 'Job started', description: r.quoteOpen ? `Quotation ${r.quoteOpen} is still marked as open. Mark it as won when you have checked it.` : (r.rows || []).map((x: any) => x.number).filter(Boolean).join(', ') });
      router.push(r.href);
    } catch (e: any) {
      const details = Object.values(e?.details || {}).filter((v): v is string => typeof v === 'string');
      setProblem(details.join(' ') || userMessage(e, 'We couldn’t start the job. Please try again.')); setBusy(false);
    }
  }
  const number = (key: 'depositPct' | 'retentionPct' | 'defectsPeriod', label: string) => <Field label={label} fieldKey={key}><input className="input text-[14px]" type="number" inputMode="decimal" min="0" max={key === 'defectsPeriod' ? 120 : 100} step={key === 'defectsPeriod' ? 1 : 'any'} placeholder={key === 'defectsPeriod' ? '6' : '0'} value={f[key]} onChange={e => set({ [key]: e.target.value })}/></Field>;
  const day = (key: 'startDate' | 'endDate', label: string) => <Field label={label} fieldKey={key}><input className="input text-[14px]" type="date" value={f[key]} onChange={e => set({ [key]: e.target.value })}/></Field>;
  return <Card className="mt-3 space-y-4 p-4 text-[14px]">
    <p>Check these against the award letter or the contract.</p>
    {problem && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200">{problem}</p>}
    <div className="grid gap-4 sm:grid-cols-2">{number('depositPct', 'Deposit or advance (%)')}{number('retentionPct', 'Retention (%)')}{number('defectsPeriod', 'Defects period (months)')}<span className="hidden sm:block"/>{day('startDate', 'Start date')}{day('endDate', 'Planned completion')}</div>
    <p className="muted">Myla sets up the job at {m(value)}{uses('contracts') ? ', with an active contract' : ''}{tender.sourceResource === 'estimates' ? ', and the budget from the quotation’s costs' : ''}.{deposit > 0 && uses('arInvoices') ? ` An invoice for the ${m(deposit)} deposit is saved as a draft.` : ''}{tender.sourceResource === 'estimates' ? '' : ' This tender has no cost lines, so add the budget on the job.'}</p>
    <div className="flex justify-end gap-2"><Button disabled={busy} onClick={onCancel}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => void start()}>Start the job</Button></div>
  </Card>;
}
