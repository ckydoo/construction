'use client';
/* Everything waiting for this person, grouped by type. The queue is derived
 * from existing records, and every decision runs through one guarded endpoint. */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from '@/components/AppLink';
import { useParams, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiSend, orgApi, refusedFields } from '@/lib/client';
import { userMessage } from '@/lib/user-message';
import { statusLabel } from '@/lib/labels';
import type { DraftInvoice, LateInvoice } from '@/lib/late-invoices';
import { num, date } from '@/lib/format';
import { WORKFLOW_RULES, type WorkItem } from '@/lib/workflow';
import { daysLate, groupWork, isApproval, lateText, timesheetBatches, type SheetBatch } from '@/lib/my-work';
import { Button, Card, ConfirmDialog, Icon, Skeleton } from '@/components/ui';
import { useDisplayMoney } from '@/components/DisplayCurrencyProvider';
import { useToast } from '@/components/Providers';

type Queue = { items: WorkItem[]; lateInvoices: LateInvoice[]; draftInvoices?: DraftInvoice[]; summary: { total: number; actionable: number } };
type Action = WorkItem['actions'][number];
const SHOWN = 3;
const BTN = 'h-11 min-w-[92px] flex-1 rounded-lg px-4 text-sm font-semibold sm:flex-none';

function when(item: WorkItem) {
  const late = daysLate(item.dueAt);
  if (item.overdue) return lateText(late) || 'Late today';
  return item.dueAt ? `Due ${date(item.dueAt)}` : '';
}
function Row({ title, detail, amount, children, testId }: { title: React.ReactNode; detail: string; amount?: string; children: React.ReactNode; testId?: string }) {
  return <div data-testid={testId} className="flex flex-wrap items-center gap-x-5 gap-y-3 px-3.5 py-3.5 sm:px-5">
    <div className="min-w-0 flex-1 basis-[200px]"><p className="text-[15px] font-semibold text-ink-900 dark:text-white">{title}</p>{detail && <p className="mt-0.5 text-[13px] muted sm:text-sm">{detail}</p>}</div>
    {amount && <p className="shrink-0 text-[15px] font-semibold tabular-nums">{amount}</p>}
    <div className="flex w-full items-center gap-2 sm:w-auto">{children}</div>
  </div>;
}
/** Turning something down stays one step further away than approving it. */
function MoreActions({ actions, label, busy, onPick }: { actions: Action[]; label: string; busy: boolean; onPick: (a: Action) => void }) {
  const [open, setOpen] = useState(false); const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  if (!actions.length) return null;
  return <div ref={box} className="relative shrink-0">
    <button type="button" aria-label={`More choices for ${label}`} aria-haspopup="menu" aria-expanded={open} disabled={busy} onClick={() => setOpen(v => !v)} className="btn-ghost h-11 w-11 rounded-lg"><Icon name="MoreHorizontal" size={18}/></button>
    {open && <div className="panel absolute right-0 top-full z-20 mt-1 w-52 p-1.5">{actions.map(a => <button key={a.id} type="button" data-testid={`work-item-action-${a.id}`} onClick={() => { setOpen(false); onPick(a); }} className={`flex min-h-10 w-full items-center rounded-md px-2.5 text-left text-sm font-medium hover:bg-slate-100 dark:hover:bg-ink-800 ${a.tone === 'red' ? 'text-red-700 dark:text-red-300' : ''}`}>{a.label}</button>)}</div>}
  </div>;
}
function Group({ id, label, count, open, onToggle, children }: { id: string; label: string; count: number; open: boolean; onToggle?: () => void; children: React.ReactNode }) {
  return <section id={id} aria-label={label} className="card scroll-mt-24">
    <div className="flex items-center gap-2.5 px-3.5 py-3.5 sm:px-5"><h2 className="text-base font-semibold text-ink-900 dark:text-white">{label}</h2><span className="text-sm tabular-nums muted">{num(count)}</span>
      {onToggle && <button type="button" onClick={onToggle} aria-expanded={open} className="ml-auto text-sm font-semibold text-brand-800 hover:underline dark:text-brand-300">{open ? 'Show fewer' : `See all ${num(count)}`}</button>}</div>
    <div className="divide-y divide-slate-200 border-t divider dark:divide-ink-800">{children}</div>
  </section>;
}

function MyWork() {
  const { org } = useParams<{ org: string }>();
  const show = useSearchParams().get('show') || '';
  const qc = useQueryClient(); const toast = useToast(); const formatMoney = useDisplayMoney();
  const [tab, setTab] = useState<'all' | 'approve' | 'do' | 'others'>('all');
  const [opened, setOpened] = useState<Set<string>>(new Set(show ? [show] : []));
  const [q, setQ] = useState(''); const [busy, setBusy] = useState(''); const [rulesOpen, setRulesOpen] = useState(false);
  const [batch, setBatch] = useState<SheetBatch | null>(null);
  const { data, isLoading, error, refetch } = useQuery<Queue>({ queryKey: ['work-items', org], queryFn: () => apiGet(orgApi(org, 'work-items')), staleTime: 15_000 });
  const late = data?.lateInvoices || [], lateCount = late.length;
  const drafts = data?.draftInvoices || [];
  const items = useMemo(() => data?.items || [], [data]);
  const mine = items.filter(i => i.canAct), others = items.filter(i => !i.canAct);
  const approve = mine.filter(i => isApproval(i.resource)), todo = mine.filter(i => !isApproval(i.resource));
  const needle = q.trim().toLowerCase();
  const hit = (...v: (string | null | undefined)[]) => !needle || v.some(x => String(x || '').toLowerCase().includes(needle));
  const visible = (tab === 'all' ? mine : tab === 'approve' ? approve : tab === 'do' ? todo : others)
    .filter(i => hit(i.number, i.title, i.projectName, i.resourceLabel));
  const lateRows = tab === 'all' || tab === 'do' ? late.filter(i => hit(i.number, i.clientName, i.projectName, 'late invoices')) : [];
  const draftRows = tab === 'all' || tab === 'do' ? drafts.filter(i => hit(i.number, i.clientName, i.projectName, 'invoices to send')) : [];
  const ready = !isLoading;

  // A link from Home opens the group it names.
  useEffect(() => { if (ready && show) document.getElementById(`work-${show}`)?.scrollIntoView({ block: 'start' }); }, [ready, show]);

  const refresh = () => { for (const key of ['work-items', 'overview', 'meta', 'profitability']) qc.invalidateQueries({ queryKey: [key, org] }); };
  const send = (item: WorkItem, action: string) => apiSend(orgApi(org, 'work-items/action'), 'POST', { resource: item.resource, id: item.id, action });
  async function run(item: WorkItem, action: Action) {
    if (busy) return; setBusy(item.key);
    try {
      const r: any = await send(item, action.id);
      toast.push({ title: `${action.label} · done`, description: `${item.number || item.singular} is now ${statusLabel(action.to).toLowerCase()}.`, tone: 'success' });
      if (r?.warning) toast.push({ title: `Check ${item.number || 'this record'}`, description: r.warning, tone: 'warning' });
      refresh();
    } catch (err: any) {
      toast.push({ title: 'Could not complete that action', description: refusedFields(err) || userMessage(err, 'Refresh My work and try again.'), tone: 'error' }); refetch();
    } finally { setBusy(''); }
  }
  async function approveBatch(b: SheetBatch) {
    if (busy) return; setBusy(b.key);
    let done = 0, problem = ''; const uncosted: string[] = [];
    for (const item of b.items) {
      try { const r: any = await send(item, 'approve'); done++; if (r?.warning) uncosted.push(item.number || item.title); } catch (err: any) { problem ||= userMessage(err, 'Open the rest and try again.'); }
    }
    toast.push(done === b.items.length
      ? { title: `${done} time sheet${done === 1 ? '' : 's'} approved`, tone: 'success' }
      : { title: `${done} of ${b.items.length} time sheets approved`, description: problem, tone: 'error' });
    if (uncosted.length) toast.push({ title: 'Some hours have no labour cost', description: `${uncosted.join(', ')} ${uncosted.length === 1 ? 'adds' : 'add'} nothing to the job’s cost. Return ${uncosted.length === 1 ? 'it' : 'them'} to draft, enter the labour cost, then approve again.`, tone: 'warning' });
    setBatch(null); setBusy(''); refresh();
  }
  const toggle = (id: string) => setOpened(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const itemRow = (item: WorkItem) => {
    // An answer has to be written on the record, so that button opens it.
    const answer = item.resource === 'rfis';
    const main = answer ? undefined : item.actions[0], rest = answer ? item.actions : item.actions.slice(1);
    const name = item.title && item.title !== item.number ? item.title : '';
    return <Row key={item.key} testId="work-item" title={[item.number, name].filter(Boolean).join(' · ') || item.singular}
      detail={[item.projectName, when(item), !item.canAct && `With the ${item.assignedRole}`].filter(Boolean).join(' · ')}
      amount={item.resource === 'timesheets' ? (item.hours ? `${num(item.hours)} hours` : undefined) : item.amount !== null ? formatMoney(item.amount, item.currency) : undefined}>
      <Link href={item.href} className={`btn-outline ${BTN}`}>{answer && item.canAct ? 'Answer' : 'Open'}</Link>
      {main && <Button data-testid={`work-item-action-${main.id}`} className={BTN} loading={busy === item.key} disabled={!!busy} onClick={() => run(item, main)}>{main.label.replace(/^Approve .*/, 'Approve')}</Button>}
      <MoreActions actions={rest} label={item.number || item.title} busy={!!busy} onPick={a => run(item, a)}/>
    </Row>;
  };
  const groups = groupWork(visible);
  const tabs = [
    { id: 'all', label: 'All', count: mine.length + lateCount + drafts.length }, { id: 'approve', label: 'To approve', count: approve.length },
    { id: 'do', label: 'To do', count: todo.length + lateCount + drafts.length }, { id: 'others', label: 'Waiting on others', count: others.length },
  ] as const;

  return <div data-testid="my-work-page">
    <h1 className="page-title">My work</h1>
    <p className="mt-1 text-[15px] muted">Everything waiting for you, most overdue first</p>
    <div className="area-tabs mt-3 flex items-end gap-x-6 overflow-x-auto" role="group" aria-label="Show">
      {tabs.map(t => <button key={t.id} type="button" aria-pressed={tab === t.id} onClick={() => setTab(t.id)} className={`-mb-px min-h-11 shrink-0 whitespace-nowrap border-b-2 text-sm ${tab === t.id ? 'border-brand-500 font-semibold text-ink-900 dark:text-white' : 'border-transparent font-medium muted hover:text-ink-900 dark:hover:text-white'}`}>{t.label} <span className="tabular-nums">{ready ? num(t.count) : ''}</span></button>)}
    </div>
    {items.length > 20 && <div className="relative mt-4 sm:max-w-xs"><Icon name="Search" size={16} className="absolute left-3 top-3.5 text-slate-400"/><input aria-label="Search my work" className="input h-11 pl-9 text-sm" placeholder="Number, job or name" value={q} onChange={e => setQ(e.target.value)}/></div>}
    <div className="mt-5 space-y-4">
      {error ? <Card className="p-5"><p role="alert" className="mb-3 text-sm">Your work could not be loaded.</p><Button onClick={() => refetch()}>Try again</Button></Card>
        : !ready ? Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-40"/>)
        : !groups.length && !lateRows.length && !draftRows.length ? <Card className="flex items-center gap-3 px-5 py-6 text-[15px]"><span data-testid="my-work-empty" className="flex items-center gap-3"><Icon name="CheckCircle2" size={20} className="text-emerald-600"/>{needle ? 'Nothing matches your search.' : tab === 'others' ? 'Nothing is waiting on anyone else.' : 'Nothing is waiting for you.'}</span></Card>
        : <>
          {lateRows.length > 0 && <Group id="work-late-invoices" label="Late invoices" count={needle ? lateRows.length : lateCount} open={opened.has('late-invoices')} onToggle={lateRows.length > SHOWN ? () => toggle('late-invoices') : undefined}>
            {(opened.has('late-invoices') ? lateRows : lateRows.slice(0, SHOWN)).map(i => <Row key={i.id} testId="late-invoice" title={i.clientName || i.number} detail={[i.number, i.projectName, lateText(i.daysLate)].filter(Boolean).join(' · ')} amount={formatMoney(i.amount, i.currency)}>
              <Link href={`/${org}/m/arInvoices?open=${encodeURIComponent(i.id)}`} className={`btn-outline ${BTN}`}>Open</Link>
              <Link href={`/${org}/m/arInvoices?open=${encodeURIComponent(i.id)}&send=1`} className={`btn-outline ${BTN}`}>Remind</Link>
            </Row>)}
          </Group>}
          {draftRows.length > 0 && <Group id="work-draft-invoices" label="Invoices to send" count={draftRows.length} open={opened.has('draft-invoices')} onToggle={draftRows.length > SHOWN ? () => toggle('draft-invoices') : undefined}>
            {(opened.has('draft-invoices') ? draftRows : draftRows.slice(0, SHOWN)).map(i => <Row key={i.id} testId="draft-invoice" title={i.clientName || i.number} detail={[i.number, i.projectName, 'Not sent yet'].filter(Boolean).join(' · ')} amount={formatMoney(i.amount, i.currency)}>
              <Link href={`/${org}/m/arInvoices?open=${encodeURIComponent(i.id)}`} className={`btn-outline ${BTN}`}>Open</Link>
            </Row>)}
          </Group>}
          {groups.map(g => {
            const open = opened.has(g.resource), sheets = g.resource === 'timesheets' && tab !== 'others' && !open;
            const batches = sheets ? timesheetBatches(g.items) : [];
            const more = g.resource === 'timesheets' ? g.items.length > batches.length || open || batches.length > SHOWN : g.items.length > SHOWN;
            return <Group key={g.resource} id={`work-${g.resource}`} label={g.label} count={g.items.length} open={open} onToggle={more ? () => toggle(g.resource) : undefined}>
              {sheets ? batches.slice(0, SHOWN).map(b => b.items.length === 1 ? itemRow(b.items[0]) : <Row key={b.key} testId="work-batch" title={`${b.projectName || 'No job'} · ${b.items.length} time sheets`} detail={b.weekEnd ? `Week to ${date(b.weekEnd)}` : 'No week given'} amount={b.hours ? `${num(b.hours)} hours` : undefined}>
                <Button className={BTN} onClick={() => toggle(g.resource)}>Open</Button>
                <Button className={BTN} loading={busy === b.key} disabled={!!busy} onClick={() => setBatch(b)}>Approve all</Button>
              </Row>) : (open ? g.items : g.items.slice(0, SHOWN)).map(itemRow)}
            </Group>;
          })}
        </>}
    </div>
    <div className="mt-8">
      <button type="button" data-testid="workflow-rules-toggle" aria-expanded={rulesOpen} onClick={() => setRulesOpen(v => !v)} className="flex min-h-11 items-center gap-1.5 text-sm font-medium muted hover:text-ink-900 dark:hover:text-white">Who can approve what<Icon name={rulesOpen ? 'ChevronUp' : 'ChevronDown'} size={16}/></button>
      {rulesOpen && <Card className="mt-2 divide-y divide-slate-200 dark:divide-ink-800"><dl data-testid="workflow-rules" className="divide-y divide-slate-200 dark:divide-ink-800">
        {WORKFLOW_RULES.map(rule => <div key={rule.resource} className="flex flex-wrap gap-x-6 gap-y-1 px-5 py-3 text-sm"><dt className="basis-[220px] font-semibold">{rule.label}</dt>
          <dd className="min-w-0 flex-1 muted">Owner, administrator, {Array.from(new Set(rule.actions.flatMap(a => a.roles))).filter(r => !['OWNER', 'ADMIN'].includes(r)).map(r => r.replace(/_/g, ' ').toLowerCase()).join(', ')}. Late after {rule.slaDays} days.</dd></div>)}
      </dl></Card>}
    </div>
    <ConfirmDialog safe open={!!batch} onClose={() => { if (!busy) setBatch(null); }} loading={!!busy} confirmLabel="Approve all" onConfirm={() => batch && approveBatch(batch)}
      title={batch ? `Approve ${batch.items.length} time sheets?` : ''} description={batch ? `${batch.projectName || 'No job'}${batch.weekEnd ? `, week to ${date(batch.weekEnd)}` : ''}. ${batch.hours ? `${num(batch.hours)} hours in total. ` : ''}Each one is recorded under your name.` : ''}/>
  </div>;
}
export default function MyWorkPage() { return <Suspense fallback={<Skeleton className="h-96"/>}><MyWork/></Suspense>; }
