'use client';
/* A job's money: what it is worth, what is claimed, what each part costs, and
 * the claims and variations behind those figures. */
import { useState } from 'react';
import Link from '@/components/AppLink';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Drawer, Field, Icon } from './ui';
import ActionMenu, { type MenuAction } from './ActionMenu';
import SendDocument from './SendDocument';
import VariationDrawer from './VariationDrawer';
import { useToast } from './Providers';
import { apiGet, apiSend, orgApi } from '@/lib/client';
import { dayMonth, money } from '@/lib/format';
import { NO_SECTION, suggestedRelease, type ClaimSummary, type JobFinance } from '@/lib/job-finance';
import { statusLabel } from '@/lib/labels';
import { toneFor } from '@/lib/resources';
import { userMessage } from '@/lib/user-message';

const plain = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 0 });
const th = 'px-4 py-3 text-[13px] font-medium muted', td = 'px-4 py-3 text-[14px]';
const heading = 'text-[17px] font-semibold text-ink-900 dark:text-white';
export type VariationTarget = { row?: any } | null;

/** Four figures across the top of the tab. */
export function FinanceFigures({ finance: f, owed, today, format }: { finance: JobFinance; owed: { outstanding: number; daysOverdue: number } | null; today: string; format: (v: number) => string }) {
  const { retention: r, variations: v } = f, base = f.claim.contract - v.approved;
  const next = f.claims.filter(c => c.resource === 'arInvoices' && c.dueDate && c.dueDate >= today && ['ISSUED', 'PARTIALLY_PAID'].includes(c.status)).map(c => c.dueDate!).sort()[0];
  const items: [string, string, string, boolean][] = [
    ['Contract value', format(f.claim.contract), v.count ? `${format(base)} ${v.approved < 0 ? 'less' : 'plus'} ${v.count} ${v.count === 1 ? 'variation' : 'variations'}` : v.waiting ? `${v.waiting} ${v.waiting === 1 ? 'variation' : 'variations'} waiting for approval` : 'No variations', false],
    ['Claimed to date', format(f.claimed), f.claim.contract ? `${Math.round(f.claimed / f.claim.contract * 100)}% of the contract` : 'No contract value yet', false],
    ...(owed ? [['Outstanding', format(owed.outstanding), owed.daysOverdue > 0 ? `${owed.daysOverdue} ${owed.daysOverdue === 1 ? 'day' : 'days'} overdue` : owed.outstanding > 0 && next ? `Due ${dayMonth(next)}` : 'Nothing is owed', owed.daysOverdue > 0] as [string, string, string, boolean]] : []),
    ['Retention held', format(r.left), r.drafted > 0 ? `${format(r.drafted)} is on a draft invoice, not sent yet` : r.due > 0 ? `${format(r.due)} is due for release` : r.left > 0 ? r.finalDate && r.released > 0 ? `Due ${dayMonth(r.finalDate)}` : `Half at completion, half after ${r.months} months` : r.pct || f.claim.retentionPct ? `${r.pct || f.claim.retentionPct}% is held from each claim` : 'No retention on this job', false],
  ];
  return <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">{items.map(([label, value, sub, alert]) => <Card key={label} className="p-4 sm:p-5"><p className="text-[13px] muted sm:text-sm">{label}</p>
    <p className="mt-1.5 break-words text-xl font-semibold tabular-nums tracking-tight text-ink-900 dark:text-white sm:text-[26px]">{value}</p><p className={`mt-1.5 text-[13px] ${alert ? 'font-medium text-red-700 dark:text-red-300' : 'muted'}`}>{sub}</p></Card>)}</div>;
}

export function CostBySection({ finance: f, action }: { finance: JobFinance; action?: React.ReactNode }) {
  const rows = f.costs || [], total = (k: 'price' | 'budget' | 'cost' | 'onOrder' | 'remaining') => rows.reduce((t, r) => t + r[k], 0), loose = rows.find(r => r.key === 'none');
  const left = (v: number) => v < -0.004 ? <span className="font-semibold text-red-700 dark:text-red-300">{plain(-v)} over</span> : plain(v);
  return <section><div className="mb-2.5 flex items-center justify-between gap-3"><h2 className={heading}>Cost by section</h2>{action}</div>
    <Card className="hidden overflow-x-auto md:block"><table className="w-full"><thead><tr className="border-b divider"><th scope="col" className={`${th} text-left`}>Section</th>{['Price', 'Budget', 'Cost to date', 'On order', 'Remaining'].map(h => <th key={h} scope="col" className={`${th} text-right`}>{h}</th>)}</tr></thead>
      <tbody className="divide-y divider">{rows.map(r => <tr key={r.key}><th scope="row" className={`${td} text-left font-semibold`}>{r.name}{r.note && <span className="block text-[13px] font-normal muted">{r.note}</span>}</th>
        {[plain(r.price), plain(r.budget), plain(r.cost), plain(r.onOrder)].map((v, i) => <td key={i} className={`${td} text-right tabular-nums`}>{v}</td>)}<td className={`${td} text-right tabular-nums`}>{r.price < 0 ? plain(r.remaining) : left(r.remaining)}</td></tr>)}
        <tr className="font-semibold text-ink-900 dark:text-white"><td className={td}>Total, {f.currency}</td>{(['price', 'budget', 'cost', 'onOrder'] as const).map(k => <td key={k} className={`${td} text-right tabular-nums`}>{plain(total(k))}</td>)}<td className={`${td} text-right tabular-nums`}>{left(total('remaining'))}</td></tr></tbody></table></Card>
    <Card className="divide-y divider md:hidden">{rows.map(r => <details key={r.key} className="group"><summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden"><Icon name="ChevronRight" size={16} className="shrink-0 muted transition group-open:rotate-90"/>
        <span className="min-w-0 flex-1 break-words text-[15px] font-semibold">{r.name}{r.note && <span className="block text-[13px] font-normal muted">{r.note}</span>}</span><span className="shrink-0 text-right text-[14px] tabular-nums">{r.remaining < -0.004 && r.price >= 0 ? left(r.remaining) : `${plain(r.remaining)} left`}</span></summary>
      <dl className="space-y-1.5 px-4 pb-3 pl-11 text-[14px]">{[['Price', r.price], ['Budget', r.budget], ['Cost to date', r.cost], ['On order', r.onOrder]].map(([k, v]) => <div key={k} className="flex justify-between"><dt className="muted">{k}</dt><dd className="tabular-nums">{plain(Number(v))}</dd></div>)}</dl></details>)}
      <p className="flex justify-between px-4 py-3 text-[15px] font-semibold"><span>Total, {f.currency}</span><span className="tabular-nums">{total('remaining') < -0.004 ? left(total('remaining')) : `${plain(total('remaining'))} left`}</span></p></Card>
    {f.uncosted > 0 && <p className="mt-2.5 text-[13px] text-amber-700 dark:text-amber-300">{f.uncosted === 1 ? 'One approved time sheet has' : `${f.uncosted} approved time sheets have`} no labour cost, so the cost above is too low. Return {f.uncosted === 1 ? 'it' : 'them'} to draft, enter the labour cost, then approve again.</p>}
    {loose && (loose.cost > 0 || loose.onOrder > 0) && <p className="mt-2.5 text-[13px] muted">“{NO_SECTION}” holds costs that name no part of the job. Open the bill, order, claim or time sheet and choose one.</p>}
  </section>;
}

const PAID = ['PAID'];
function claimStatus(c: ClaimSummary, today: string): { text: string; tone: 'green' | 'red' | 'amber' | 'blue' | 'slate' } {
  if (PAID.includes(c.status)) return { text: 'Paid', tone: 'green' };
  if (c.resource === 'arInvoices' && ['ISSUED', 'OVERDUE', 'PARTIALLY_PAID'].includes(c.status) && c.dueDate)
    return c.dueDate < today ? { text: `Overdue since ${dayMonth(c.dueDate)}`, tone: 'red' } : { text: `${c.status === 'PARTIALLY_PAID' ? 'Part paid, due' : 'Due'} ${dayMonth(c.dueDate)}`, tone: 'slate' };
  return { text: statusLabel(c.status), tone: toneFor(c.status) as any };
}
export function ClaimsList({ org, projectId, finance: f, today, canWriteTo, action }: { org: string; projectId: string; finance: JobFinance; today: string; canWriteTo: (resource: string) => boolean; action?: React.ReactNode }) {
  const m = (v: number) => money(v, f.currency);
  const href = (c: ClaimSummary) => c.editable && canWriteTo(c.resource) ? `/${org}/projects/${projectId}/claim?editing=${c.id}` : `/${org}/m/${c.resource}?open=${c.id}`;
  return <section><div className="mb-2.5 flex items-center justify-between gap-3"><h2 className={heading}>Claims and invoices</h2>{action}</div>
    {!f.claims.length ? <Card className="p-5 text-[14px] muted">No claims yet. Start one when some of the work is done.</Card> : <Card className="overflow-hidden">
      <div className={`hidden grid-cols-[1.4fr_1fr_1fr_1fr_1.2fr] border-b divider sm:grid`} aria-hidden>{['Claim', 'Date', 'Work done', 'Invoice', 'Status'].map((h, i) => <span key={h} className={`${th} ${i === 2 || i === 3 ? 'text-right' : ''}`}>{h}</span>)}</div>
      <ul className="divide-y divider">{f.claims.map(c => { const s = claimStatus(c, today); return <li key={c.id}><Link href={href(c)} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-[14px] transition hover:bg-slate-50 dark:hover:bg-ink-800/60 sm:grid sm:grid-cols-[1.4fr_1fr_1fr_1fr_1.2fr] sm:gap-0 sm:p-0">
        <span className="min-w-0 flex-1 basis-1/2 break-words font-semibold text-ink-900 dark:text-white sm:px-4 sm:py-3">{c.title}<span className="block text-[13px] font-normal muted">{c.resource === 'paymentApps' ? 'Payment certificate' : c.number}{c.asked !== null && `, ${m(c.asked)} claimed`}</span></span>
        <span className="order-last w-1/3 text-[13px] muted sm:order-none sm:w-auto sm:px-4 sm:text-[14px] sm:py-3">{c.date ? dayMonth(c.date) : ''}</span><span className="hidden text-right tabular-nums sm:block sm:px-4 sm:py-3">{c.work === null ? '' : m(c.work)}</span>
        <span className="text-right font-medium tabular-nums sm:px-4 sm:py-3 sm:font-normal">{m(c.amount)}</span><span className="order-last ml-auto sm:order-none sm:ml-0 sm:px-4 sm:py-2.5"><Badge tone={s.tone}>{s.text}</Badge></span></Link></li>; })}</ul></Card>}
  </section>;
}

export function VariationsList({ org, projectId, finance: f, rows, canEdit, onEdit, onEmail }: { org: string; projectId: string; finance: JobFinance; rows: any[]; canEdit: boolean; onEdit: (row: any) => void; onEmail: (row: any) => void }) {
  const qc = useQueryClient(), toast = useToast();
  if (!rows.length) return null;
  const copy = async (row: any) => {
    try { const r: any = await apiGet(orgApi(org, `projects/${projectId}/variations?link=${row.id}`)); await navigator.clipboard.writeText(r.link); toast.push({ tone: 'success', title: 'Link copied', description: 'Send it to the client by WhatsApp or text. Anyone with the link can answer.' }); }
    catch (e: any) { toast.push({ tone: 'error', title: 'The link could not be copied', description: userMessage(e, 'Please try again.') }); }
  };
  const approve = async (row: any) => {
    try { const r: any = await apiSend(orgApi(org, 'work-items/action'), 'POST', { resource: 'changeOrders', id: row.id, action: 'approve' }); await qc.invalidateQueries(); toast.push({ tone: 'success', title: 'Variation approved', description: `It is now part of the contract, the budget and the next claim.${Number(row.timeExtension) > 0 && !r?.warning ? ' The completion date has moved.' : ''}` }); if (r?.warning) toast.push({ tone: 'warning', title: 'Check this', description: r.warning }); }
    catch (e: any) { toast.push({ tone: 'error', title: 'This could not be approved', description: userMessage(e, 'Please try again.') }); }
  };
  return <section><h2 className={`${heading} mb-2.5`}>Variations</h2><Card className="divide-y divider">{rows.map(v => {
    const waiting = ['SUBMITTED', 'UNDER_REVIEW'].includes(v.status), open = waiting || ['DRAFT', 'REJECTED'].includes(v.status);
    const answer = v.clientDecision ? `${v.clientDecision === 'APPROVED' ? 'Approved' : 'Declined'} by ${v.clientDecisionBy}${v.clientNote ? `: ${v.clientNote}` : ''}` : waiting ? 'Waiting for the client' : '';
    const items: MenuAction[] = [{ label: 'View', icon: 'Eye', href: `/${org}/m/changeOrders?open=${v.id}` }, ...(canEdit && open ? [{ label: 'Change', icon: 'Pencil', onSelect: () => onEdit(v) }] : []),
      ...(canEdit && waiting ? [{ label: 'Email to client', icon: 'Send', onSelect: () => onEmail(v) }, { label: 'Copy approval link', icon: 'Link2', onSelect: () => void copy(v) }, { label: 'Mark as approved', icon: 'Check', onSelect: () => void approve(v) }] : [])];
    return <div key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-[14px]"><span className="min-w-0 basis-full break-words sm:flex-1 sm:basis-0"><span className="font-semibold text-ink-900 dark:text-white">{v.name || v.number}</span><span className="block text-[13px] muted">{[v.number, Number(v.timeExtension) > 0 && `${v.timeExtension} extra ${Number(v.timeExtension) === 1 ? 'day' : 'days'}`, answer].filter(Boolean).join(' · ')}</span></span>
      <span className="flex-1 tabular-nums sm:flex-none">{money(Number(v.amount) || 0, f.currency)}</span><Badge tone={toneFor(v.status)}>{waiting ? 'Sent' : statusLabel(v.status)}</Badge><ActionMenu variant="ghost" label={`More for ${v.name || v.number}`} title={v.name} items={items}/></div>; })}</Card></section>;
}

/** Drawers for the job's money, kept in one place so any button on the page can open them. */
export function FinanceDrawers({ org, project, finance: f, markup, budgets, budget, variation, setVariation, email, setEmail, releasing, setReleasing }: {
  org: string; project: any; finance: JobFinance; markup: number; budgets: any[]; budget: number | null; variation: VariationTarget; setVariation: (v: VariationTarget) => void; email: any; setEmail: (row: any) => void; releasing: boolean; setReleasing: (v: boolean) => void;
}) {
  return <><VariationDrawer org={org} projectId={project.id} jobName={project.name} currency={f.currency} contract={f.claim.contract} budget={budget} markup={markup} open={!!variation} variation={variation?.row} costs={variation?.row ? budgets.find(b => b.changeOrderId === variation.row.id) : undefined}
    onClose={() => setVariation(null)} onSaved={(row, sent) => { setVariation(null); if (sent) setEmail(row); }}/>
    {email && <SendDocument org={org} resource={email.kind || email.invoiceDate ? 'arInvoices' : 'changeOrders'} row={email} open onClose={() => setEmail(null)}/>}
    <ReleaseRetention key={releasing ? 'open' : 'shut'} org={org} projectId={project.id} finance={f} open={releasing} onClose={() => setReleasing(false)}/></>;
}
function ReleaseRetention({ org, projectId, finance: f, open, onClose }: { org: string; projectId: string; finance: JobFinance; open: boolean; onClose: () => void }) {
  const r = f.retention, free = Math.max(0, Math.round((r.left - r.drafted) * 100) / 100), router = useRouter(), qc = useQueryClient(), toast = useToast();
  const [amount, setAmount] = useState(String(suggestedRelease(r) || '')), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function save() {
    setBusy(true); setError('');
    try { const x: any = await apiSend(orgApi(org, `projects/${projectId}/retention`), 'POST', { amount: Number(amount) }); await qc.invalidateQueries(); onClose(); toast.push({ tone: 'success', title: 'Draft invoice created', description: `${x.row.number} is ready for you to check and send.` }); router.push(`/${org}/m/arInvoices?open=${x.row.id}`); }
    catch (e: any) { setError(userMessage(e, 'This could not be saved. Please try again.')); setBusy(false); }
  }
  return <Drawer open={open} onClose={() => !busy && onClose()} title="Release retention" subtitle={`${money(r.left, f.currency)} held`} footer={<div className="flex justify-end gap-2"><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" loading={busy} disabled={!(Number(amount) > 0)} onClick={() => void save()}>Create draft invoice</Button></div>}>
    <div className="space-y-4 p-4 text-[14px]"><p className="muted">{r.due > 0 ? `${money(r.due, f.currency)} is due now.` : `Half is usually released when the work is complete, and the rest ${r.months} months later.${suggestedRelease(r) < free ? ' The first half is filled in.' : ''}`}</p>
      <Field label={`Amount to release (${f.currency})`} fieldKey="amount" error={error}><input className="input text-[14px]" type="number" inputMode="decimal" min="0" max={free} step="any" value={amount} onChange={e => { setAmount(e.target.value); setError(''); }}/></Field></div></Drawer>;
}
