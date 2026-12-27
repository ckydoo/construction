'use client';
/* A claim for work done. The person enters how much is done; the previous
 * claims, retention, deposit and total are worked out from the contract. */
import { Suspense, useMemo, useState } from 'react';
import Link from '@/components/AppLink';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, Icon, Skeleton } from '@/components/ui';
import SendDocument from '@/components/SendDocument';
import { textLink } from '@/components/QuoteSections';
import { useToast } from '@/components/Providers';
import { useUnsavedGuard } from '@/components/useUnsavedGuard';
import { apiGet, apiSend, orgApi, PAGE_META } from '@/lib/client';
import { normaliseLines } from '@/lib/financial';
import { date, money } from '@/lib/format';
import { lineKey, MAX_DONE, pctOf, rowKey, workOutClaim, type ClaimBasis, type ClaimEntry } from '@/lib/job-finance';
import { localDay } from '@/lib/quote-studio';
import { taxEnabled } from '@/lib/tax-settings';
import { userMessage } from '@/lib/user-message';

type Loaded = { project: { id: string; name: string; number: string; status: string; clientId: string }; currency: string; claim: ClaimBasis; record: any; can: { invoice: boolean; certificate: boolean; certify: boolean } };
type Typed = Record<string, string>;
const plain = (v: number) => v.toLocaleString('en-US', v % 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {});
type Unit = 'pct' | 'amount';
const cents = (v: number) => Math.round(v * 100) / 100;
/** The price behind each box. Work taken out has a price below zero, and is typed without the minus. */
const pricesOf = (basis: ClaimBasis): Record<string, number> => Object.fromEntries(basis.rows.flatMap(r => [[rowKey(r), Math.abs(r.price)], ...r.lines.map(l => [lineKey(l.index), Math.abs(l.price)])]));
/** What was typed, as percentages. An amount keeps every decimal, so it comes back to the same cent. */
const numbers = (t: Typed, unit: Unit, prices: Record<string, number>): ClaimEntry => Object.fromEntries(Object.entries(t).filter(([k, v]) => v.trim() !== '' && Number.isFinite(Number(v)) && (unit === 'pct' || prices[k])).map(([k, v]) => [k, unit === 'pct' ? Number(v) : Number(v) / prices[k] * 100]));

/** What was typed on a saved draft, read back from its lines. */
function typedBefore(record: any, basis: ClaimBasis, certify: boolean): { typed: Typed; byLine: boolean; unit: Unit } {
  const done: Record<string, number> = {}, prices = pricesOf(basis); let byLine = false;
  for (const l of normaliseLines(record?.items)) {
    const at = /^work:(\d+)$/.exec(l.source || '');
    if (at) { const x = basis.rows.flatMap(r => r.lines).find(w => w.index === Number(at[1])); if (x) { byLine = true; done[lineKey(x.index)] = Math.abs(cents(x.previous + l.total)); } }
    else if (l.source === 'work' || l.source?.startsWith('var:')) { const r = basis.rows.find(w => w.key === l.source && (w.key !== 'work' || w.name === l.section)); if (r) done[rowKey(r)] = Math.abs(cents(r.previous + l.total)); }
  }
  // A percentage with two decimals cannot always give the same amount back. Amounts can.
  const unit: Unit = certify || Object.entries(done).some(([k, v]) => cents(prices[k] * pctOf(v, prices[k]) / 100) !== v) ? 'amount' : 'pct';
  return { typed: Object.fromEntries(Object.entries(done).map(([k, v]) => [k, String(unit === 'amount' ? v : pctOf(v, prices[k]))])), byLine, unit };
}

export default function Page() { return <Suspense fallback={<Skeleton className="h-96"/>}><Claim/></Suspense>; }

function Claim() {
  const { org, id } = useParams<{ org: string; id: string }>(), search = useSearchParams(), editing = search.get('editing') || '', certify = search.get('certify') === '1';
  const back = `/${org}/projects/${encodeURIComponent(id)}?tab=finances`;
  // Kept out of the shared cache so a refresh in the background cannot change figures under the person's hands.
  const { data, error, isFetching, refetch } = useQuery<Loaded>({ queryKey: ['claim', org, id, editing], queryFn: () => apiGet(orgApi(org, `projects/${id}/claims${editing ? `?editing=${encodeURIComponent(editing)}` : ''}`)), staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false });
  const { data: meta }: any = useQuery({ queryKey: ['meta', org], queryFn: () => apiGet(orgApi(org, PAGE_META)) });
  const problem = (title: string, text: string) => <Card><EmptyState icon="FileText" title={title} description={text} action={<Link className="btn-primary btn-md" href={back}>Back to the job</Link>}/></Card>;
  if (error) return problem('This claim could not be opened', userMessage(error, 'Please try again.'));
  if (!data || !meta) return <div className="space-y-4"><Skeleton className="h-10 w-1/3"/><Skeleton className="h-96"/></div>;
  if (data.project.status === 'CLOSED') return problem('This job is closed', 'Reopen the job to claim more work.');
  if (!data.claim.rows.length) return problem('No contract value yet', 'Add the contract value to the job first. Claims are worked out from it.');
  if (certify && data.record?.status !== 'SUBMITTED') return problem('This certificate is not waiting', 'Only a certificate that was sent for approval can be certified.');
  if (certify && !data.can.certify) return problem('You can’t certify claims', 'Ask the owner or someone in finance to do this.');
  if (!certify && data.record && data.record.status !== 'DRAFT') return problem('This claim has been sent', 'Only a draft claim can be changed.');
  if (!data.can.invoice && !data.can.certificate) return problem('You can’t create claims', 'Ask the owner or someone in finance to do this.');
  return <ClaimForm key={`${data.claim.number}-${data.record?.id || 'new'}`} org={org} data={data} certify={certify} back={back} tax={taxEnabled(meta.config?.tax)} refreshing={isFetching} onRefresh={() => void refetch()}/>;
}

function ClaimForm({ org, data, certify, back, tax, refreshing, onRefresh }: { org: string; data: Loaded; certify: boolean; back: string; tax: boolean; refreshing: boolean; onRefresh: () => void }) {
  const { project, currency, claim: basis, record, can } = data;
  const router = useRouter(), qc = useQueryClient(), toast = useToast();
  const before = useMemo(() => typedBefore(record, basis, certify), []), prices = useMemo(() => pricesOf(basis), [basis]); // eslint-disable-line react-hooks/exhaustive-deps
  const savedRetention = record ? normaliseLines(record.items).find(l => l.source === 'retention') : null;
  const [typed, setTyped] = useState<Typed>(before.typed), [byLine, setByLine] = useState(before.byLine), [unit, setUnit] = useState<Unit>(before.unit);
  const [form, setForm] = useState({
    document: (record ? record._resource === 'paymentApps' : !can.invoice) ? 'certificate' : 'invoice', periodEnd: String(record?.periodEnd || localDay()).slice(0, 10), dueDate: String(record?.dueDate || localDay(30)).slice(0, 10), notes: String(record?.notes || ''),
    retentionPct: String(record ? (savedRetention ? parseFloat(savedRetention.description.replace(/^\D+/, '')) || 0 : 0) : basis.retentionPct), vatPct: String(record?.vatPct ?? basis.vatPct),
  });
  const [rates, setRates] = useState(false), [photos, setPhotos] = useState<File[]>([]);
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState<'' | 'draft' | 'finish'>(''), [asking, setAsking] = useState(false), [problem, setProblem] = useState<{ text: string; stale?: boolean } | null>(null), [issued, setIssued] = useState<any>(null);
  const guard = useUnsavedGuard(dirty && !busy && !issued, () => router.push(back));
  const invoice = form.document === 'invoice';
  const result = workOutClaim(basis, numbers(typed, unit, prices), { retentionPct: Number(form.retentionPct) || 0, vatPct: invoice && tax ? Number(form.vatPct) || 0 : 0 });
  const m = (v: number) => money(v, currency), less = (v: number) => v ? `– ${m(v)}` : m(0);
  const change = (patch: Partial<typeof form>) => { setForm(f => ({ ...f, ...patch })); setDirty(true); setProblem(null); };
  const type = (key: string, value: string) => { if (value !== '' && !(Number(value) >= 0)) return; setTyped(t => ({ ...t, [key]: unit === 'pct' && Number(value) > MAX_DONE ? String(MAX_DONE) : value })); setDirty(true); setProblem(null); };

  function switchUnit() {
    const to: Unit = unit === 'pct' ? 'amount' : 'pct';
    setTyped(Object.fromEntries(Object.entries(numbers(typed, unit, prices)).map(([k, v]) => [k, String(to === 'amount' ? cents(prices[k] * v / 100) : Math.round(v * 1e4) / 1e4)])));
    setUnit(to);
  }
  function switchMode() {
    // Carry over what was entered, so changing the view does not lose it.
    const next: Typed = Object.fromEntries(Object.entries(typed).filter(([k]) => k.startsWith('var:')));
    for (const r of basis.rows.filter(x => x.key === 'work')) {
      const now = result.rows.find(x => x.key === rowKey(r))!;
      if (!byLine && r.lines.length && typed[rowKey(r)] !== undefined && now.claim) for (const l of r.lines) next[lineKey(l.index)] = unit === 'pct' ? typed[rowKey(r)] : String(cents(l.price * now.done / now.price));
      else if (now.claim) next[rowKey(r)] = String(unit === 'pct' ? pctOf(now.done, now.price) : now.done);
    }
    setTyped(next); setByLine(v => !v);
  }

  async function save(finish: boolean) {
    setAsking(false);
    if (!(result.claim > 0)) { setProblem({ text: 'Enter how much more work is done. This claim is still zero.' }); return; }
    if (invoice && finish && form.dueDate && form.dueDate < localDay()) { setProblem({ text: 'The payment date has already passed. Choose a later one.' }); return; }
    setBusy(finish ? 'finish' : 'draft'); setProblem(null);
    try {
      const r: any = await apiSend(orgApi(org, `projects/${project.id}/claims`), 'POST', { document: form.document, entry: numbers(typed, unit, prices), previous: result.previous, certify, retentionPct: Number(form.retentionPct) || 0,
        vatPct: tax ? Number(form.vatPct) || 0 : 0, periodEnd: form.periodEnd, dueDate: form.dueDate, notes: form.notes, finish, editing: record?.id });
      let missed = 0;
      for (const f of photos) {
        const fd = new FormData(); fd.append('file', f); fd.append('recordId', r.row.id); fd.append('resource', r.resource);
        const x = await fetch(orgApi(org, 'files'), { method: 'POST', body: fd }).catch(() => null); if (!x?.ok) missed++;
      }
      if (missed) toast.push({ tone: 'error', title: `${missed} ${missed === 1 ? 'photo was' : 'photos were'} not added`, description: `The claim is saved. Open ${r.row.number} to add them again.` });
      await qc.invalidateQueries({ predicate: q => q.queryKey[0] !== 'claim' });
      toast.push({ tone: 'success', title: certify ? `Claim ${record.certificateNo} certified for ${m(result.claim)}` : !finish ? `Claim ${basis.number} saved as a draft` : invoice ? `Invoice ${r.row.number} created` : `Payment certificate ${r.row.number} submitted` });
      if (finish && invoice) { setDirty(false); setIssued(r.row); } else router.push(back);
    } catch (e: any) { setProblem({ text: userMessage(e, 'This claim could not be saved. Please try again.'), stale: e?.status === 409 }); setBusy(''); }
  }

  const input = (key: string, label: string, price: number, previous: number, now?: number) => <label className={`relative inline-flex items-center ${unit === 'pct' ? 'w-[116px]' : 'w-[120px]'}`}><span className="sr-only">{label}, {price < 0 ? 'taken out' : 'done'} to date {unit === 'pct' ? 'in percent' : `in ${currency}`}</span>
    <input className={`input text-right ${unit === 'pct' ? '!pr-8' : ''} text-[14px] tabular-nums`} type="number" inputMode="decimal" min="0" step="any" value={typed[key] ?? String(unit === 'pct' ? pctOf(now ?? previous, price) : Math.abs(now ?? previous))} onChange={e => type(key, e.target.value)} onFocus={e => e.target.select()}/>{unit === 'pct' && <span aria-hidden className="pointer-events-none absolute right-3 text-[14px] muted">%</span>}</label>;
  const canSplit = basis.rows.some(r => r.lines.length > 0);
  const grid = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 text-[14px] md:grid-cols-[minmax(0,1fr)_90px_100px_120px_100px]';
  const cell = 'text-right tabular-nums', wide = `${cell} hidden md:block`;
  // On a phone the price and earlier claims sit under the name.
  const under = (price: number, previous: number) => <span className="block text-[13px] font-normal tabular-nums muted md:hidden">{plain(price)}{previous ? `, ${pctOf(previous, price)}% claimed` : ''}</span>;
  const amount = (v: number) => <span className={v < 0 ? 'font-semibold text-red-700 dark:text-red-300' : v ? 'font-semibold' : 'muted'}>{plain(v)}</span>;
  const cells = (key: string, name: string, price: number, previous: number, claim: number, split: boolean) => <>
    <span className={wide}>{plain(price)}</span><span className={`${wide} muted`}>{pctOf(previous, price)}%</span>
    <span className={cell}>{split ? `${pctOf(previous + claim, price)}%` : input(key, name, price, previous, price < 0 ? previous + claim : undefined)}</span><span className={`${cell} col-span-2 md:col-span-1 ${claim ? '' : 'hidden md:block'}`}><span className="muted md:hidden">This claim </span>{amount(claim)}</span></>;
  const over = basis.rows.flatMap(r => [result.rows.find(x => x.key === rowKey(r))!]).filter(r => r.price > 0 && r.done > r.price + 0.004);
  const actions = certify ? <Button className="flex-1 sm:flex-none" variant="primary" icon="Check" disabled={!!busy || !(result.claim > 0)} loading={busy === 'finish'} onClick={() => setAsking(true)}>Certify this amount</Button> : <><Button className="flex-1 sm:flex-none" disabled={!!busy} loading={busy === 'draft'} onClick={() => void save(false)}>Save draft</Button>
    <Button className="flex-1 sm:flex-none" variant="primary" icon="FileText" disabled={!!busy || !(result.claim > 0)} loading={busy === 'finish'} onClick={() => setAsking(true)}>{invoice ? 'Create invoice' : 'Create certificate'}</Button></>;

  return <div className="space-y-6">
    <div><button type="button" onClick={guard.requestClose} className="inline-flex min-h-8 items-center gap-1.5 text-sm muted hover:text-ink-900 dark:hover:text-white"><Icon name="ArrowLeft" size={15}/>{project.name}</button>
      <div className="mt-1 flex flex-wrap items-start justify-between gap-3"><div><div className="flex items-center gap-2.5"><h1 className="page-title">{certify ? 'Certify claim' : 'Claim'} {record?.claimNo || record?.certificateNo || basis.number}</h1><Badge tone="slate">{certify ? 'Waiting' : 'Draft'}</Badge></div>
        <p className="mt-1.5 text-sm muted">Work done up to {date(form.periodEnd)}</p></div><div className="hidden gap-2 sm:flex">{actions}</div></div></div>
    {problem && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-[14px] text-red-800 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200"><span>{problem.text}</span>{problem.stale && <Button size="sm" loading={refreshing} onClick={() => { setDirty(false); setTyped({}); setProblem(null); onRefresh(); }}>Refresh</Button>}</div>}
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0"><p className="mb-3 text-[14px]">{certify ? 'Change the work done to what was agreed. The invoice and the next claim follow these amounts.' : `Enter how much of each ${byLine ? 'line' : 'section'} is done. Myla works out the invoice.`}</p>
        <Card className="overflow-hidden"><div aria-hidden className={`${grid} hidden border-b text-[13px] font-medium muted divider md:grid`}><span>Section</span><span className="text-right">Price</span><span className="text-right">Previously claimed</span><span className="text-right">Done to date</span><span className="text-right">This claim</span></div>
          <div className="divide-y divider">{basis.rows.map((r, i) => { const now = result.rows[i], split = byLine && r.lines.length > 0; return <div key={rowKey(r)}>
            <div className={`${grid} ${split ? 'bg-slate-50 dark:bg-ink-800/40' : ''}`}><span className="min-w-0 break-words font-semibold text-ink-900 dark:text-white">{r.name}{r.note && <span className="block text-[13px] font-normal muted">{r.note}</span>}{under(r.price, r.previous)}</span>
              {cells(rowKey(r), r.name, r.price, r.previous, now.claim, split)}</div>
            {split && r.lines.map(l => { const pct = numbers(typed, unit, prices)[lineKey(l.index)], done = pct === undefined || pct === pctOf(l.previous, l.price) ? l.previous : l.price * pct / 100; return <div key={l.index} className={`${grid} border-t divider`}><span className="min-w-0 break-words md:pl-3">{l.itemNo && <span className="muted">{l.itemNo} </span>}{l.description}{under(l.price, l.previous)}</span>
              {cells(lineKey(l.index), l.description, l.price, l.previous, Math.round((done - l.previous) * 100) / 100, false)}</div>; })}</div>; })}
            <div className={`${grid} font-semibold text-ink-900 dark:text-white`}><span>Total, {currency}{under(basis.contract, result.previous)}</span><span className={wide}>{plain(basis.contract)}</span><span className={wide}>{Math.round(pctOf(result.previous, basis.contract))}%</span><span className={cell}>{Math.round(pctOf(result.done, basis.contract))}%</span><span className={`${cell} col-span-2 md:col-span-1`}><span className="font-normal muted md:hidden">This claim </span>{plain(result.claim)}</span></div></div></Card>
        {over.length > 0 && <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-[14px] text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-100">{over.map(r => r.name).join(', ')} {over.length === 1 ? 'comes' : 'come'} to more than the agreed price, by {m(cents(over.reduce((t, r) => t + r.done - r.price, 0)))}. Claim this only if the work was measured again and the client agrees.</p>}
        <div className="flex flex-wrap gap-x-5">{canSplit && <button type="button" className={`${textLink} mt-3`} onClick={switchMode}><Icon name="ListChecks" size={16}/>{byLine ? 'Enter it by section instead' : 'Enter it line by line instead'}</button>}
        <button type="button" className={`${textLink} mt-3`} onClick={switchUnit}><Icon name="ArrowRightLeft" size={16}/>{unit === 'pct' ? 'Enter amounts instead' : 'Enter percentages instead'}</button></div>
        {result.rows.some(r => r.claim < 0 && r.price > 0) && <p className="mt-2 text-[13px] muted">A section below what was claimed before takes the difference off this claim.</p>}
        {basis.unsent.length > 0 && <p className="mt-2 text-[13px] muted">{basis.unsent.join(', ')} {basis.unsent.length === 1 ? 'is' : 'are'} still a draft, so nothing is taken off for {basis.unsent.length === 1 ? 'it' : 'them'}. Send {basis.unsent.length === 1 ? 'it' : 'them'} first, or cancel {basis.unsent.length === 1 ? 'it' : 'them'} if you will not use {basis.unsent.length === 1 ? 'it' : 'them'}.</p>}
        {basis.otherCurrency && <p className="mt-2 text-[13px] muted">This job also has invoices in another currency. They are not part of these figures.</p>}
      </div>
      <div className="space-y-4">
        <Card className="space-y-3 p-4 sm:p-5"><h2 className="text-[16px] font-semibold text-ink-900 dark:text-white">This claim</h2>
          <dl className="space-y-2.5 text-[14px]" data-testid="claim-sums">{([['Work done to date', m(result.done)], ['Previously claimed', less(result.previous)], ['This claim', m(result.claim)], ...(result.retention || Number(form.retentionPct) ? [[`Retention, ${Number(form.retentionPct) || 0}%`, less(result.retention)]] : []),
            ...(result.deposit || basis.depositLeft ? [['Less deposit', less(result.deposit)]] : []), ...(result.earlier ? [['Less earlier invoices', less(result.earlier)]] : []), ...(result.vat ? [[`VAT, ${Number(form.vatPct)}%`, m(result.vat)]] : [])] as [string, string][]).map(([k, v]) =>
            <div key={k} className="flex justify-between gap-3"><dt className="muted">{k}</dt><dd className="shrink-0 font-medium tabular-nums text-ink-900 dark:text-white">{v}</dd></div>)}
            <div className="flex justify-between gap-3 border-t pt-3 text-[16px] font-semibold text-ink-900 divider dark:text-white"><dt>{invoice ? 'Invoice total' : 'Net certified'}</dt><dd className="tabular-nums">{m(result.total)}</dd></div></dl>
          {rates ? <div className="grid grid-cols-2 gap-3"><Field label="Retention (%)" fieldKey="retentionPct"><input className="input text-[14px]" type="number" inputMode="decimal" min="0" max="100" step="any" value={form.retentionPct} onChange={e => change({ retentionPct: e.target.value })}/></Field>{tax && invoice && <Field label="VAT (%)" fieldKey="vatPct"><input className="input text-[14px]" type="number" inputMode="decimal" min="0" max="100" step="any" value={form.vatPct} onChange={e => change({ vatPct: e.target.value })}/></Field>}</div>
            : <button type="button" className={textLink} onClick={() => setRates(true)}>Change retention{tax && invoice ? ' or VAT' : ''}</button>}</Card>
        {certify ? <Card className="space-y-2.5 p-4 text-[14px] sm:p-5">{[['Claimed', m(Number(record.claimedAmount) || Number(record.grossCertified) || 0)], ['Certified', m(result.claim)]].map(([k, v]) => <p key={k} className="flex justify-between gap-3"><span className="muted">{k}, before retention</span><span className="font-medium tabular-nums">{v}</span></p>)}</Card> : <>
        <Card className="space-y-4 p-4 sm:p-5"><h2 className="text-[16px] font-semibold text-ink-900 dark:text-white">Send it as</h2>
          <Field label="Document" fieldKey="document" hint={can.invoice && can.certificate && !record ? 'Choose “Payment certificate” if a consultant must approve the amount first.' : undefined}><select className="select text-[14px]" value={form.document} disabled={!!record || !can.invoice || !can.certificate} onChange={e => change({ document: e.target.value })}><option value="invoice">Invoice</option><option value="certificate">Payment certificate</option></select></Field>
          <Field label="Work done up to" fieldKey="periodEnd"><input className="input text-[14px]" type="date" value={form.periodEnd} onChange={e => change({ periodEnd: e.target.value })}/></Field>
          {invoice && <Field label="Payment due" fieldKey="dueDate"><input className="input text-[14px]" type="date" value={form.dueDate} onChange={e => change({ dueDate: e.target.value })}/></Field>}</Card>
        <Card><details open={!!form.notes || undefined}><summary className="cursor-pointer px-4 py-4 text-[14px] font-semibold sm:px-5">Photos and notes <span className="font-normal muted">Show the client what was done</span></summary><div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
          <Field label="Notes" fieldKey="notes"><textarea className="input !h-auto min-h-24 py-2 text-[14px]" maxLength={3000} value={form.notes} onChange={e => change({ notes: e.target.value })}/></Field>
          <label className="btn-outline btn-md cursor-pointer"><Icon name="Image" size={16}/>Add photos<input type="file" accept="image/*,application/pdf" multiple className="sr-only" onChange={e => { const files = Array.from(e.target.files || []); e.target.value = ''; const big = files.filter(f => f.size > 12 * 1024 * 1024); if (big.length) setProblem({ text: `${big[0].name} is larger than 12 MB, so it was not added.` }); setPhotos(p => [...p, ...files.filter(f => !big.includes(f))].slice(0, 20)); setDirty(true); }}/></label>
          {photos.length > 0 && <ul className="space-y-1 text-[14px]">{photos.map((f, i) => <li key={i} className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate">{f.name}</span><button type="button" className="flex h-9 w-9 items-center justify-center muted" aria-label={`Remove ${f.name}`} onClick={() => setPhotos(p => p.filter((_, x) => x !== i))}><Icon name="X" size={16}/></button></li>)}</ul>}
          {photos.length > 0 && <p className="text-[13px] muted">Photos are kept with this claim. They are not attached to the email.</p>}</div></details></Card></>}
      </div>
    </div>
    <div className="app-canvas sticky bottom-[calc(76px+env(safe-area-inset-bottom,0px))] z-10 -mx-4 flex gap-2 px-4 py-2.5 sm:hidden">{actions}</div>
    <ConfirmDialog safe open={asking} onClose={() => setAsking(false)} onConfirm={() => void save(true)} title={certify ? `Certify ${m(result.claim)} of work?` : invoice ? `Create this invoice for ${m(result.total)}?` : `Create this certificate for ${m(result.total)}?`} confirmLabel={certify ? 'Certify' : invoice ? 'Create invoice' : 'Create certificate'}
      description={certify ? `${m(result.total)} can then be invoiced. The next claim starts from these amounts.` : invoice ? 'It becomes a final invoice and its amounts can no longer be changed. You choose when to email it to the client.' : 'It goes for approval. Once approved, it becomes an invoice.'}/>
    <ConfirmDialog {...guard.dialog}/>
    {issued && <SendDocument org={org} resource="arInvoices" row={issued} open onClose={() => router.push(back)}/>}
  </div>;
}
