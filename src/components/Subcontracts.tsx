'use client';
/* The subcontractors on a job: what they claimed, what is held back and what is
 * still to pay. A claim or a release becomes a supplier bill. */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Drawer, Field } from './ui';
import ActionMenu, { type MenuAction } from './ActionMenu';
import { useToast } from './Providers';
import { apiSend, orgApi } from '@/lib/client';
import { money } from '@/lib/format';
import { localDay } from '@/lib/quote-studio';
import { workOutSubcontract, type SubcontractSummary } from '@/lib/subcontracts';
import { userMessage } from '@/lib/user-message';

type Props = { org: string; projectId: string; rows: SubcontractSummary[]; currency: string; /** Parts of the job a cost can be put against. */ sections: string[]; closed: boolean; canBill: boolean };
type Open = { row: SubcontractSummary; kind: 'claim' | 'release' } | null;
export default function Subcontracts(p: Props) {
  const [open, setOpen] = useState<Open>(null), m = (v: number) => money(v, p.currency);
  if (!p.rows.length) return null;
  return <section><h2 className="mb-2.5 text-[17px] font-semibold text-ink-900 dark:text-white">Subcontractors</h2>
    <Card className="divide-y divider">{p.rows.map(s => {
      const draft = s.status === 'DRAFT', claim = p.canBill && !p.closed && !draft;
      const items: MenuAction[] = [{ label: 'Open the subcontract', icon: 'FileSignature', href: `/${p.org}/m/contracts?open=${s.id}` }, { label: 'See their bills', icon: 'FileInput', href: `/${p.org}/projects/${encodeURIComponent(p.projectId)}?tab=finances&list=apBills` },
        ...(p.canBill && !draft && s.held > 0 ? [{ label: 'Release retention', icon: 'Wallet', onSelect: () => setOpen({ row: s, kind: 'release' }) }] : [])];
      return <div key={s.id} className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 text-[14px]">
        <span className="min-w-0 basis-full break-words lg:flex-1 lg:basis-0"><span className="font-semibold text-ink-900 dark:text-white">{s.company || s.name}</span>{draft && <span className="ml-2"><Badge tone="slate">Draft</Badge></span>}<span className="block text-[13px] muted">{draft ? 'Mark this subcontract as active to record claims' : [s.company && s.name, s.number].filter(Boolean).join(' · ')}</span>{s.papers && <span className="mt-0.5 block text-[13px] font-medium text-red-700 dark:text-red-300">{s.papers}</span>}</span>
        <dl className="grid basis-full grid-cols-3 gap-x-4 sm:flex-1 sm:basis-0 lg:flex-none lg:basis-auto lg:grid-cols-[150px_110px_110px]">{[['Claimed', m(s.claimed), `of ${m(s.value)}`], ['Retention held', m(s.held), ''], ['To pay', m(s.toPay), '']].map(([k, v, note]) => <div key={k}><dt className="text-[13px] muted">{k}</dt><dd className="font-medium tabular-nums">{v}{note && <span className="block text-[13px] font-normal muted">{note}</span>}</dd></div>)}</dl>
        <span className="flex items-center gap-1">{claim && <Button size="sm" onClick={() => setOpen({ row: s, kind: 'claim' })}>Record a claim</Button>}<ActionMenu variant="ghost" label={`More for ${s.company || s.name}`} title={s.company || s.name} items={items}/></span></div>; })}</Card>
    {open && <SubcontractBill key={`${open.kind}-${open.row.id}`} {...p} row={open.row} kind={open.kind} onClose={() => setOpen(null)}/>}
  </section>;
}

function SubcontractBill({ org, projectId, currency, sections, row: s, kind, onClose }: Props & { row: SubcontractSummary; kind: 'claim' | 'release'; onClose: () => void }) {
  const qc = useQueryClient(), toast = useToast(), release = kind === 'release', m = (v: number) => money(v, currency);
  const [f, setF] = useState({ done: '', release: release ? String(s.held) : '', retentionPct: String(s.retentionPct), invoiceNo: '', billDate: localDay(), dueDate: localDay(30), section: s.section });
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  const set = (patch: Partial<typeof f>) => { setF(x => ({ ...x, ...patch })); setError(''); };
  const r = workOutSubcontract(s, f.done === '' ? s.claimed : Number(f.done), Number(f.retentionPct)), over = Math.round((s.claimed + r.claim - s.value) * 100) / 100;
  const ready = release ? Number(f.release) > 0 : r.claim > 0;
  async function save(finish: boolean) {
    setBusy(finish ? 'finish' : 'draft'); setError('');
    try {
      const x: any = await apiSend(orgApi(org, `projects/${projectId}/subcontracts`), 'POST', { contractId: s.id, ...(release ? { release: Number(f.release), previous: s.held } : { done: Number(f.done), retentionPct: Number(f.retentionPct) || 0, previous: s.claimed }), invoiceNo: f.invoiceNo, billDate: f.billDate, dueDate: f.dueDate, section: f.section, finish });
      await qc.invalidateQueries(); onClose();
      toast.push({ tone: 'success', title: finish ? `Bill ${x.row.number} is ready to pay` : `Bill ${x.row.number} saved as a draft`, description: finish ? 'Record the payment on the bill when you pay it.' : undefined });
      if (x.warning) toast.push({ tone: 'warning', title: 'Check what you saved', description: x.warning });
    } catch (e: any) { setError(userMessage(e, 'This could not be saved. Please try again.')); setBusy(''); }
  }
  const number = (key: 'done' | 'release' | 'retentionPct', label: string, hint?: string) => <Field label={label} fieldKey={key} hint={hint}><input className="input text-[14px]" type="number" inputMode="decimal" min="0" step="any" value={f[key]} onChange={e => set({ [key]: e.target.value })}/></Field>;
  const day = (key: 'billDate' | 'dueDate', label: string) => <Field label={label} fieldKey={key}><input className="input text-[14px]" type="date" value={f[key]} onChange={e => set({ [key]: e.target.value })}/></Field>;
  return <Drawer open onClose={() => !busy && onClose()} title={release ? 'Release retention' : `Claim ${s.claims + 1}`} subtitle={s.company || s.name}
    footer={<div className="flex flex-wrap justify-end gap-2"><Button disabled={!!busy} onClick={onClose}>Cancel</Button><Button disabled={!!busy || !ready} loading={busy === 'draft'} onClick={() => void save(false)}>Save draft</Button><Button variant="primary" disabled={!!busy || !ready} loading={busy === 'finish'} onClick={() => void save(true)}>Ready to pay</Button></div>}>
    <div className="space-y-4 p-4 text-[14px]">
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200">{error}</p>}
      {s.papers && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-100">{s.papers}. Ask for a new one before you pay.</p>}
      {release ? number('release', `Amount to release (${currency})`, `${m(s.held)} is held.`) : number('done', `Value of work done to date (${currency})`, `All their work so far, as you agreed it. ${m(s.claimed)} was claimed before, of ${m(s.value)}.`)}
      {over > 0.004 && !release && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-100">This is {m(over)} more than the subcontract. Check that you agreed the extra work.</p>}
      <div className="grid gap-4 sm:grid-cols-2">{!release && number('retentionPct', 'Retention (%)')}
        <Field label="Their invoice number" fieldKey="invoiceNo"><input className="input text-[14px]" maxLength={80} value={f.invoiceNo} onChange={e => set({ invoiceNo: e.target.value })}/></Field>{day('billDate', 'Bill date')}{day('dueDate', 'Payment due')}</div>
      {!release && sections.length > 1 && <Field label="Part of the job" fieldKey="section"><select className="select text-[14px]" value={f.section} onChange={e => set({ section: e.target.value })}><option value="">Not chosen</option>{sections.map(x => <option key={x}>{x}</option>)}</select></Field>}
      {!release && <Card className="space-y-2.5 p-4">{[['This claim', m(r.claim)], [`Retention, ${Number(f.retentionPct) || 0}%`, r.retention ? `– ${m(r.retention)}` : m(0)], ['To pay now', m(r.net)]].map(([k, v], i) => <p key={k} className={`flex justify-between gap-3 ${i === 2 ? 'border-t pt-2.5 font-semibold divider' : ''}`}><span className={i === 2 ? '' : 'muted'}>{k}</span><span className="tabular-nums">{v}</span></p>)}</Card>}
      <p className="muted">{release ? 'It becomes a supplier bill. The work was already counted as a cost, so the job cost does not change.' : 'It becomes a supplier bill for the amount to pay now. The job cost counts the whole claim, including what you hold back.'}</p>
    </div>
  </Drawer>;
}
