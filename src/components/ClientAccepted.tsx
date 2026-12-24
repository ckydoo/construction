'use client';
/* The client said yes. One check sets up the job, its contract, its budget and
 * the deposit invoice from the quotation, so nothing is typed again. */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Drawer, Field, Icon } from './ui';
import { useToast } from './Providers';
import { apiSend, orgApi } from '@/lib/client';
import { userMessage } from '@/lib/user-message';
import { money } from '@/lib/format';
import { groupSections } from '@/lib/quote-pricing';
import { localDay, quoteTotals, type QuoteDraft } from '@/lib/quote-studio';

export default function ClientAccepted({ org, quote, draft, total, depositPct, uses, open, onClose }: {
  org: string; quote: any; draft: QuoteDraft; total: number; depositPct: number; /** The sections this company has switched on. */ uses: (resource: string) => boolean; open: boolean; onClose: () => void;
}) {
  const router = useRouter(); const qc = useQueryClient(); const toast = useToast();
  const [form, setForm] = useState({ acceptedBy: '', method: 'WRITTEN', deposit: String(depositPct || ''), retention: String(draft.retentionPct || ''), startDate: localDay(), confirmed: false });
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const set = (patch: Partial<typeof form>) => { setForm(f => ({ ...f, ...patch })); setProblem(''); };
  const pct = (v: string) => Math.min(100, Math.max(0, Number(v) || 0));
  const m = (v: number) => money(v, draft.currency);
  const price = quoteTotals(draft).price, sections = groupSections(draft.items).length;
  const deposit = Math.round(total * pct(form.deposit)) / 100;

  const unpriced = draft.items.filter(l => l.description.trim() && !(l.unitPrice > 0)).length;

  async function start() {
    setBusy(true); setProblem('');
    try {
      if (quote.submissionReviewed !== true) await apiSend(orgApi(org, `records/estimates/${quote.id}`), 'PATCH', { submissionReviewed: true });
      const r: any = await apiSend(orgApi(org, `records/estimates/${quote.id}/convert`), 'POST', {
        to: 'quote-to-job', acceptance: { method: form.method, acceptedBy: form.acceptedBy, confirmed: form.confirmed },
        deal: { depositPct: pct(form.deposit), retentionPct: pct(form.retention), startDate: form.startDate },
      });
      qc.invalidateQueries();
      toast.push(r.missed?.length
        ? { tone: 'error', title: 'Job started, with something left to do', description: `The ${r.missed.join(' and ')} could not be set up. Add ${r.missed.length > 1 ? 'them' : 'it'} from the job page, or ask someone who manages finances.` }
        : { tone: 'success', title: 'Job started', description: (r.rows || []).map((x: any) => x.number).filter(Boolean).join(', ') });
      router.push(r.href);
    } catch (e: any) {
      const details = Object.values(e?.details || {}).filter((v): v is string => typeof v === 'string');
      setProblem(details.join(' ') || userMessage(e, 'We couldn’t start the job. Please try again.')); setBusy(false);
    }
  }

  const makes = [
    ['Job', draft.name || 'This quotation'],
    uses('contracts') ? ['Contract', `${m(total)}, with every line at the quoted price`] : ['Contract value', `${m(total)}, kept on the job`],
    ['Budget', `${m(price.cost)}, ${!uses('budgets') ? 'kept on the job' : sections > 1 ? `in the same ${sections} sections` : 'from your cost lines'}`],
    ...(deposit > 0 && uses('arInvoices') ? [['Deposit invoice', `${m(deposit)}, saved as a draft for you to check`]] : []),
  ];
  return <Drawer open={open} onClose={() => !busy && onClose()} title="Client accepted" subtitle={[quote.number, m(total)].filter(Boolean).join(' · ')}
    footer={<div className="flex justify-end gap-2"><Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!form.acceptedBy.trim() || !form.confirmed} onClick={start}>Start the job</Button></div>}>
    <div className="space-y-4 p-4 text-[14px]">
      {problem && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200">{problem}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Accepted by" fieldKey="acceptedBy" required><input className="input text-[14px]" maxLength={160} value={form.acceptedBy} onChange={e => set({ acceptedBy: e.target.value })} placeholder="Name of the person"/></Field>
        <Field label="How" fieldKey="method"><select className="select text-[14px]" value={form.method} onChange={e => set({ method: e.target.value })}><option value="WRITTEN">In writing</option><option value="VERBAL">Verbally</option></select></Field>
        <Field label="Deposit (%)" fieldKey="deposit"><input className="input text-[14px]" type="number" inputMode="decimal" min="0" max="100" step="any" placeholder="0" value={form.deposit} onChange={e => set({ deposit: e.target.value })}/></Field>
        <Field label="Retention (%)" fieldKey="retention"><input className="input text-[14px]" type="number" inputMode="decimal" min="0" max="100" step="any" placeholder="0" value={form.retention} onChange={e => set({ retention: e.target.value })}/></Field>
        <Field label="Start date" fieldKey="startDate"><input className="input text-[14px]" type="date" value={form.startDate} onChange={e => set({ startDate: e.target.value })}/></Field>
      </div>
      <section><h3 className="text-[15px] font-semibold text-ink-900 dark:text-white">Myla sets up</h3>
        <ul className="mt-2 divide-y divider rounded-lg border divider">{makes.map(([k, v]) => <li key={k} className="flex items-start gap-3 px-3 py-2.5"><Icon name="Check" size={16} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400"/><span><span className="font-semibold">{k}</span><span className="block muted">{v}</span></span></li>)}</ul></section>
      {unpriced > 0 && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[14px] text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-100">{unpriced} {unpriced === 1 ? 'line has' : 'lines have'} no price, so {unpriced === 1 ? 'it is' : 'they are'} not in the contract value.</p>}
      <label className="flex items-start gap-2.5"><input type="checkbox" className="mt-1" checked={form.confirmed} onChange={e => set({ confirmed: e.target.checked })}/><span>I confirm the client accepted this work at {m(total)}.</span></label>
    </div>
  </Drawer>;
}
