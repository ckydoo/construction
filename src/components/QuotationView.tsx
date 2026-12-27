'use client';
/* One quotation, opened to read: the document as the client gets it, with the
 * builder's own figures beside it. Changing it happens in the quotation editor. */
import { useState, type ReactNode } from 'react';
import Link from '@/components/AppLink';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ConfirmDialog, Icon, StatusPill } from './ui';
import ActionMenu, { type MenuAction } from './ActionMenu';
import ConvertFlow from './ConvertFlow';
import RecordDetail from './RecordDetail';
import SendDocument, { SentHistory } from './SendDocument';
import { useToast } from './Providers';
import { apiGet, apiSend, orgApi } from '@/lib/client';
import { documentPreviewHref } from '@/lib/document-preview';
import { date, money as show } from '@/lib/format';
import { CLIENT_PRICE_VIEWS, clientPriceView, hasSections, type ClientPriceView } from '@/lib/quote-pricing';
import { normaliseLines } from '@/lib/financial';
import { RESOURCE_MAP } from '@/lib/resources';
import { userMessage } from '@/lib/user-message';

const TABS = [{ id: 'quotation', label: 'Quotation' }, { id: 'details', label: 'Costs and details' }, { id: 'files', label: 'Files and comments' }] as const;
type Money = { total: number; currency: string; deposit: number; depositPct: number; cost: number; contingency: number; profit: number };

export default function QuotationView({ org, row, client, money, can, send, children }: {
  org: string; row: any; client: string; money: Money; can: { edit: boolean; remove: boolean; download: boolean }; send: boolean; /** The document itself. */ children: ReactNode;
}) {
  const router = useRouter(), qc = useQueryClient(), toast = useToast();
  const status = String(row.status || 'DRAFT'), draft = ['DRAFT', 'INTERNAL_REVIEW'].includes(status), sent = status === 'SUBMITTED', won = status === 'AWARDED';
  const [tab, setTab] = useState<typeof TABS[number]['id']>('quotation');
  const [sending, setSending] = useState(send && can.edit && (draft || sent || won)), [next, setNext] = useState(false), [removing, setRemoving] = useState(false), [busy, setBusy] = useState(false);
  const lines = normaliseLines(row.items), view = clientPriceView(row, lines);
  const [saving, setSaving] = useState<ClientPriceView | ''>('');
  const m = (v: number) => show(v, money.currency);
  const edit = `/${org}/quotes/${encodeURIComponent(row.id)}/edit`, pdf = orgApi(org, `pdf/estimates/${encodeURIComponent(row.id)}`);

  const linked = tab === 'details' ? [['clients', row.clientId], ['leads', row.leadId]].filter(x => x[1]) as [string, string][] : [];
  const { data: refs } = useQuery<any>({ queryKey: ['quote-refs', org, row.clientId, row.leadId], enabled: linked.length > 0, staleTime: 60_000,
    queryFn: async () => Object.fromEntries(await Promise.all(linked.map(async ([r, id]) => [r, (await apiGet(orgApi(org, `records/${r}?mode=refs&ids=${encodeURIComponent(id)}`)).catch(() => null))?.options || []]))) });

  async function changeView(to: ClientPriceView) {
    if (to === view || saving) return;
    setSaving(to);
    try {
      await apiSend(orgApi(org, `records/estimates/${row.id}`), 'PATCH', { clientPrices: to, submissionReviewed: false });
      qc.invalidateQueries({ queryKey: ['record', org, 'estimates', row.id] }); router.refresh();
    } catch (e: any) { toast.push({ tone: 'error', title: 'Could not change the prices shown', description: userMessage(e, 'Please try again.') }); setSaving(''); }
  }
  async function remove() {
    setBusy(true);
    try {
      await apiSend(orgApi(org, `records/estimates/${row.id}`), 'DELETE');
      qc.invalidateQueries({ queryKey: ['records', org, 'estimates'] }); toast.push({ tone: 'success', title: 'Quotation deleted' }); router.push(`/${org}/m/estimates`);
    } catch (e: any) { toast.push({ tone: 'error', title: 'Could not delete the quotation', description: userMessage(e, 'Please try again.') }); setBusy(false); setRemoving(false); }
  }

  const main = can.edit && (draft || sent) ? <Button variant="primary" icon="Send" onClick={() => setSending(true)}>{sent ? 'Send again' : 'Send to client'}</Button> : null;
  const editable = can.edit && !won;
  const menu = (phone: boolean): MenuAction[] => [
    ...(phone && can.edit && draft ? [{ label: 'Client accepted', icon: 'Check', href: `${edit}?next=accept` }] : []),
    ...(phone && can.edit && sent ? [{ label: 'Send again', icon: 'Send', onSelect: () => setSending(true) }] : []),
    ...(can.edit && won ? [{ label: 'Send again', icon: 'Send', onSelect: () => setSending(true) }] : []),
    ...(can.edit ? [{ label: 'Next steps', icon: 'ArrowRightLeft', onSelect: () => setNext(true) }] : []),
    { label: 'Open to print', icon: 'ExternalLink', onSelect: () => { window.open(documentPreviewHref(org, 'estimates', row.id), '_blank', 'noopener'); } },
    ...(can.remove ? [{ label: 'Delete', icon: 'Trash2', danger: true, onSelect: () => setRemoving(true) }] : []),
  ];
  const line = (label: string, value: string) => <p className="flex justify-between gap-3"><span className="muted">{label}</span><span className="font-semibold tabular-nums">{value}</span></p>;
  const figures = <aside className="space-y-4 text-[14px]">
    <Card className="space-y-1.5 p-4"><p className="muted">Quotation total</p><p className="break-words !mb-3 text-[24px] font-bold leading-tight tracking-tight tabular-nums text-ink-900 dark:text-white">{m(money.total)}</p>
      {money.deposit > 0 && line(`Deposit, ${money.depositPct}%`, m(money.deposit))}
      {line('Valid until', row.noExpiry === true ? 'No expiry' : row.validUntil ? date(row.validUntil) : 'Not set')}</Card>
    <Card className="p-4"><h2 className="text-[15px] font-semibold text-ink-900 dark:text-white">Prices the client sees</h2>
      {can.edit && draft ? <div role="group" aria-label="Prices the client sees" className="mt-2.5 flex rounded-lg bg-slate-100 p-1 dark:bg-ink-800">
        {CLIENT_PRICE_VIEWS.filter(v => v.id !== 'SECTION' || hasSections(lines)).map(v => { const on = (saving || view) === v.id; return <button key={v.id} type="button" aria-pressed={on} disabled={!!saving} onClick={() => void changeView(v.id)}
          className={`min-h-9 flex-1 whitespace-nowrap rounded-md px-1 text-[13px] font-semibold transition ${on ? 'bg-white text-ink-900 shadow-sm dark:bg-ink-600 dark:text-white' : 'muted hover:text-ink-900 dark:hover:text-white'}`}>{v.label}</button>; })}</div>
        : <p className="mt-1 muted">{CLIENT_PRICE_VIEWS.find(v => v.id === view)?.label}</p>}</Card>
    {money.cost > 0 && <Card className="space-y-1.5 p-4"><h2 className="!mb-2 text-[15px] font-semibold text-ink-900 dark:text-white">Only your team sees this</h2>
      {line('Your cost', m(money.cost))}{money.contingency > 0 && line('Contingency', m(money.contingency))}{line('Your profit', m(money.profit))}</Card>}
  </aside>;

  return <div className="space-y-5">
    <div><Link href={`/${org}/m/estimates`} className="inline-flex min-h-8 items-center gap-1.5 text-sm muted hover:text-ink-900 dark:hover:text-white"><Icon name="ArrowLeft" size={15}/>Quotations</Link>
      <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><div className="flex flex-wrap items-center gap-2.5"><h1 className="page-title min-w-0 break-words">{row.name || row.title || 'Quotation'}</h1>{status === 'DRAFT' ? <Badge>Draft</Badge> : <StatusPill status={status}/>}</div>
          <p className="mt-1.5 text-sm muted">{[row.number, client].filter(Boolean).join(' · ')}</p></div>
        <div className="hidden flex-wrap gap-2 sm:flex">{main}
          {can.edit && sent && <Link href={`${edit}?next=accept`} className="btn-outline btn-md"><Icon name="Check" size={15}/>Client accepted</Link>}
          {editable && <Link href={edit} className="btn-outline btn-md"><Icon name="Pencil" size={15}/>Edit</Link>}
          {can.download && <a href={pdf} download className="btn-outline btn-md"><Icon name="Download" size={15}/>Download PDF</a>}
          <ActionMenu label="More for this quotation" items={menu(draft)}/></div></div></div>
    <nav aria-label="Quotation sections" className="area-tabs flex gap-x-5 overflow-x-auto sm:gap-x-7">
      {TABS.map(t => <button key={t.id} type="button" aria-current={t.id === tab ? 'page' : undefined} onClick={() => setTab(t.id)} className={`flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 text-sm transition ${t.id === tab ? 'border-brand-500 font-semibold text-ink-900 dark:text-white' : 'border-transparent font-medium muted hover:text-ink-900 dark:hover:text-white'}`}>{t.label}</button>)}</nav>

    {tab === 'quotation' ? <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_290px]"><div className={`min-w-0 transition-opacity ${saving ? 'opacity-50' : ''}`} aria-busy={!!saving}>{children}</div>{figures}</div>
      : <>{tab === 'details' && can.edit && <SentHistory org={org} resource="estimates" id={row.id}/>}
        <RecordDetail key={tab} org={org} def={RESOURCE_MAP.estimates} row={row} open={false} part={tab} onClose={() => {}} refs={refs || {}} canEdit={can.edit} canRemove={can.remove}/></>}

    <div className="app-canvas sticky bottom-[calc(76px+env(safe-area-inset-bottom,0px))] z-10 -mx-4 flex gap-2 px-4 py-2.5 sm:hidden [&>button:first-child]:flex-1">{can.edit && sent ? <Link href={`${edit}?next=accept`} className="btn-primary btn-md flex-1"><Icon name="Check" size={16}/>Client accepted</Link> : main}
      {editable && <Link href={edit} aria-label="Edit" title="Edit" className={main ? 'btn-outline btn-icon' : 'btn-outline btn-md flex-1'}><Icon name="Pencil" size={18}/>{!main && 'Edit'}</Link>}
      {can.download && <a href={pdf} download aria-label="Download PDF" title="Download PDF" className={main || editable ? 'btn-outline btn-icon' : 'btn-outline btn-md flex-1'}><Icon name="Download" size={18}/>{!main && !editable && 'Download PDF'}</a>}
      <ActionMenu label="More for this quotation" title={row.name} items={menu(true)}/></div>

    {can.edit && <SendDocument org={org} resource="estimates" row={row} open={sending} onClose={() => { setSending(false); if (send) router.replace(`/${org}/quotes/${encodeURIComponent(row.id)}`); router.refresh(); }} onEdit={() => router.push(edit)}/>}
    {can.edit && <ConvertFlow org={org} resource="estimates" row={row} open={next} onClose={() => { setNext(false); router.refresh(); }}/>}
    <ConfirmDialog open={removing} onClose={() => setRemoving(false)} loading={busy} onConfirm={() => void remove()} title={`Delete ${row.name || 'quotation'}?`}
      description="If something else still uses it, it will be kept. Otherwise it leaves this list, and you can bring it back from Settings, under Data tools."/>
  </div>;
}
