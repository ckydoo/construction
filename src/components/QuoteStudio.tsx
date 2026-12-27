'use client';
/* A quotation on one page: who it is for, the work in sections, and the price.
 * It writes a normal estimates record, so PDFs, email and reports work unchanged. */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from '@/components/AppLink';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiSend, orgApi, PAGE_META } from '@/lib/client';
import { userMessage } from '@/lib/user-message';
import { statusLabel } from '@/lib/labels';
import { money } from '@/lib/format';
import { CURRENCIES, PROJECT_TYPES, RESOURCE_MAP, toneFor } from '@/lib/resources';
import { resourceFullyEnabled } from '@/lib/module-visibility';
import { normaliseCompanyProfile } from '@/lib/company';
import { MAX_ITEM_LINES } from '@/lib/financial';
import { clientQuoteLines } from '@/lib/client-pricing';
import { CLIENT_PRICE_VIEWS, type ClientPriceView } from '@/lib/quote-pricing';
import { parseSource } from '@/lib/boq';
import { canUseQuotationAI } from '@/lib/ai-quotation';
import { aiSubscriptionAllowed } from '@/lib/ai-entitlement';
import { blankQuoteDraft, localDay, quoteDraftFromRow, quoteDraftFromTemplate, quoteReadiness, quoteTotals, templatePayloadFromDraft, toRecordPayload, validateQuoteDraft, withDefaultDates, type QuoteDraft } from '@/lib/quote-studio';
import { Badge, Button, Card, ConfirmDialog, Drawer, Field, Icon } from './ui';
import ActionMenu from './ActionMenu';
import SearchSelect from './SearchSelect';
import SendDocument from './SendDocument';
import QuoteSections, { textLink } from './QuoteSections';
import QuotePreview from './QuotePreview';
import QuoteStart, { useQuoteTemplates } from './QuoteStart';
import { keepFile, takeOver } from '@/lib/doc-client';
import BoqImport, { type ImportedBoq } from './BoqImport';
import ClientAccepted from './ClientAccepted';
import { useToast } from './Providers';
import { useUnsavedGuard } from './useUnsavedGuard';

const TERMS = [
  { label: 'Included', text: 'Includes all labour, materials, supervision, plant and site cleaning for the work listed.' },
  { label: 'Not included', text: 'Excludes statutory approvals, unforeseen underground services and any work not listed.' },
  { label: 'Site access', text: 'The client provides safe site access, water and electricity during normal working hours.' },
  { label: 'Payment', text: 'Payment is due 30 days from the date of each invoice unless we agree otherwise in writing.' },
];
/** A starting point the builder reads and changes, so the terms are never blank by accident. */
const STARTING_TERMS = `${TERMS[0].text}\n${TERMS[1].text}`;
export type QuoteNext = 'send' | 'accept' | 'check';
const OPEN = ['DRAFT', 'INTERNAL_REVIEW'];

/** A new quotation. Work that Myla read from a file starts here already filled in. */
export default function QuoteStudio(props: Parameters<typeof QuoteEditor>[0]) {
  const [from] = useState(() => !props.initialRow && !props.initialDraft ? takeOver<QuoteDraft>('quote') : null);
  return <QuoteEditor {...props} {...(from ? { initialDraft: from.value, initialFile: from.file } : {})}/>;
}
function QuoteEditor({ org, mode, recordId, initialRow, initialDraft, initialFile, next }: {
  org: string; mode: 'create' | 'edit'; recordId?: string; initialRow?: any; initialDraft?: QuoteDraft; initialFile?: File; next?: QuoteNext;
}) {
  const router = useRouter(); const qc = useQueryClient(); const toast = useToast();
  const [row, setRow] = useState<any>(initialRow);
  const [draft, setDraft] = useState<QuoteDraft>(() => initialRow ? quoteDraftFromRow(initialRow)
    : initialDraft ? withDefaultDates({ ...initialDraft, clientPrices: 'SECTION', status: 'DRAFT' }) : { ...blankQuoteDraft(), clientPrices: 'SECTION', scope: STARTING_TERMS });
  const json = JSON.stringify(draft);
  const [saved, setSaved] = useState(initialDraft ? '' : json);
  const [saving, setSaving] = useState(false), [failed, setFailed] = useState(''), [moving, setMoving] = useState(false), [addingClient, setAddingClient] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>(() => next === 'check' && initialRow ? quoteReadiness(quoteDraftFromRow(initialRow)) : {});
  const [view, setView] = useState<'quote' | 'import'>('quote');
  const [panel, setPanel] = useState<'' | 'preview' | 'start' | 'template' | 'send' | 'accept'>(next === 'send' || next === 'accept' ? next : '');
  const [confirming, setConfirming] = useState<'' | 'save' | 'sent'>('');
  const [details, setDetails] = useState(false), [terms, setTerms] = useState(false);
  const [templateName, setTemplateName] = useState(''), [busy, setBusy] = useState(false);
  const boqFile = useRef<File | null>(initialFile || null);
  const [boq] = useState(() => !!draft.boqSource || draft.items.length > 60);
  const [boqNow, setBoqNow] = useState(boq);

  const { data: meta }: any = useQuery({ queryKey: ['meta', org], queryFn: () => apiGet(orgApi(org, PAGE_META)) });
  const config = meta?.config || { modules: [], resources: [] };
  const company = normaliseCompanyProfile(config.company, meta?.org);
  const { data: clientRef } = useQuery<any>({ queryKey: ['refValue', org, 'clients', draft.clientId], queryFn: () => apiGet(orgApi(org, `records/clients?mode=refs&ids=${encodeURIComponent(draft.clientId)}`)), enabled: !!draft.clientId, staleTime: 60_000 });
  const clientLabel = clientRef?.options?.[0]?.label || '';
  const { data: templates } = useQuoteTemplates(org);

  const totals = quoteTotals(draft), price = totals.price;
  const isDraft = OPEN.includes(draft.status), awarded = row?.status === 'AWARDED';
  const dirty = json !== saved, auto = !!recordId && isDraft && !awarded;
  const deposit = draft.depositPct ?? company.depositPct;
  const unpriced = totals.lines.filter(l => !(l.unitPrice > 0)).length;
  const hasWork = draft.items.some(l => l.description.trim() || l.unitPrice > 0);
  const m = (v: number) => money(v, draft.currency);

  const set = <K extends keyof QuoteDraft>(key: K, value: QuoteDraft[K]) => {
    // A changed quotation needs looking at again before it is sent.
    setDraft(d => ({ ...d, [key]: value, ...(key === 'status' ? {} : { submissionReviewed: false }) }));
    setErrors(e => { const { [key]: _fixed, submissionReviewed: _r, ...rest } = e; return rest; });
  };

  const attachBoq = useCallback(async (id: string, d: QuoteDraft): Promise<QuoteDraft> => {
    const file = boqFile.current, source = parseSource(d.boqSource);
    if (!file || !source) return d;
    const form = new FormData(); form.set('file', file); form.set('resource', 'estimates'); form.set('recordId', id); form.set('note', 'The document this quotation was made from');
    const res = await fetch(orgApi(org, 'files'), { method: 'POST', body: form });
    if (!res.ok) { toast.push({ tone: 'error', title: 'The original file was not kept', description: 'Your lines are saved. Keep the file yourself, or attach it to the quotation later.' }); boqFile.current = null; return d; }
    boqFile.current = null;
    const fileId = (await res.json()).attachment.id, kept = await keepFile(org, file);
    return { ...d, boqSource: JSON.stringify({ ...source, fileId, ...(kept ? { fileIds: [fileId, kept] } : {}) }) };
  }, [org, toast]);

  /** Saves what is on the page. Returns the saved record, or null when it could not be saved. */
  const save = useCallback(async (d: QuoteDraft, quiet = false): Promise<any> => {
    const problems = validateQuoteDraft(d, !OPEN.includes(d.status));
    if (Object.keys(problems).length) {
      if (!quiet) { setErrors(problems); toast.push({ tone: 'error', title: 'A few details are still needed', description: Object.values(problems)[0] }); }
      return null;
    }
    setSaving(true); setFailed('');
    try {
      let now = d, res: any;
      if (recordId) { now = await attachBoq(recordId, d); res = await apiSend(orgApi(org, `records/estimates/${recordId}`), 'PATCH', toRecordPayload(now)); }
      else {
        res = await apiSend(orgApi(org, 'records/estimates'), 'POST', toRecordPayload(d));
        now = await attachBoq(res.row.id, d);
        if (now !== d) res = await apiSend(orgApi(org, `records/estimates/${res.row.id}`), 'PATCH', { boqSource: now.boqSource });
      }
      if (now !== d) setDraft(x => ({ ...x, boqSource: now.boqSource }));
      setSaved(JSON.stringify(now)); setRow(res.row);
      qc.invalidateQueries({ queryKey: ['records', org, 'estimates'] }); qc.invalidateQueries({ queryKey: ['record', org, 'estimates', res.row.id] });
      return res.row;
    } catch (e: any) {
      const reason = userMessage(e, 'We couldn’t save the quotation. Please try again.');
      setFailed(reason); if (!quiet) toast.push({ tone: 'error', title: 'Could not save the quotation', description: reason });
      return null;
    } finally { setSaving(false); }
  }, [recordId, org, qc, toast, attachBoq]);

  // Drafts save themselves. A quotation the client already has never changes without being asked.
  useEffect(() => {
    if (!auto || !dirty || saving) return;
    const t = setTimeout(() => { void save(draft, true); }, failed ? 8000 : 1500);
    return () => clearTimeout(t);
  }, [auto, dirty, saving, failed, draft, save]);

  const guard = useUnsavedGuard(moving || dirty && (!auto || !!failed || !!Object.keys(validateQuoteDraft(draft)).length), () => router.push(`/${org}/m/estimates`));
  async function leave() {
    if (auto && dirty && await save(draft, true)) { router.push(`/${org}/m/estimates`); return; }
    guard.requestClose();
  }

  /** Saves first, then opens the next step. A new quotation moves to its own page. */
  async function go(step: 'send' | 'accept' | '') {
    if (step) {
      const { submissionReviewed: _asked, ...missing } = quoteReadiness(draft);
      if (Object.keys(missing).length) { setErrors(missing); if (missing.scope) setTerms(true); toast.push({ tone: 'error', title: 'A few details are still needed', description: Object.values(missing)[0] }); return; }
    }
    // The guard holds an extra history entry while there is unsaved work. Letting
    // it go during the first save would step back and cancel the move.
    if (!recordId) setMoving(true);
    const r = !recordId || dirty ? await save(draft) : row;
    if (!r) { setMoving(false); return; }
    if (!recordId) { toast.push({ tone: 'success', title: 'Quotation saved', description: r.number }); router.replace(`/${org}/quotes/${encodeURIComponent(r.id)}/edit${step ? `?next=${step}` : ''}`); return; }
    if (step) setPanel(step);
  }
  async function confirmSave() {
    const now = { ...draft, submissionReviewed: true, ...(confirming === 'sent' ? { status: 'SUBMITTED' } : {}) };
    setDraft(now); const r = await save(now); setConfirming('');
    if (r) toast.push({ tone: 'success', title: confirming === 'sent' ? 'Marked as sent' : 'Quotation saved' });
    else if (confirming === 'sent') setDraft(draft);
  }
  async function saveTemplate() {
    const name = templateName.trim(); if (name.length < 2) return;
    const same = templates?.templates.find(t => t.name.toLowerCase() === name.toLowerCase());
    setBusy(true);
    try {
      await apiSend(orgApi(org, 'quote-templates'), 'POST', { action: same ? 'update' : 'create', ...(same ? { id: same.id } : {}), name, description: same?.description || '', payload: templatePayloadFromDraft(draft) });
      await qc.invalidateQueries({ queryKey: ['quote-templates', org] }); setPanel('');
      toast.push({ tone: 'success', title: same ? 'Template updated' : 'Template saved' });
    } catch (e: any) { toast.push({ tone: 'error', title: 'Could not save the template', description: userMessage(e, 'Please try again.') }); }
    finally { setBusy(false); }
  }
  async function exportExcel() {
    setBusy(true);
    try {
      const lines = clientQuoteLines(toRecordPayload(draft), totals.lines, totals.total).slice(0, totals.lines.length);
      const quote = { title: draft.name || 'Quotation', number: row?.number, company: company.displayName, currency: draft.currency, lines, contingency: price.contingency, contingencyPct: draft.contingencyPct || 0, total: totals.total };
      const { fillBoqFile, newBoqFile } = await import('@/lib/boq-excel');
      const source = parseSource(draft.boqSource);
      let bytes: ArrayBuffer | null = null, note = '';
      // Only an Excel BOQ has a layout to fill in. Work read from a PDF or photo gets a new file.
      const inLayout = !!source && Object.keys(source.layout).length > 0;
      const original = !inLayout ? null : boqFile.current ? await boqFile.current.arrayBuffer() : source?.fileId ? await fetch(orgApi(org, `files/${source.fileId}`)).then(r => r.ok ? r.arrayBuffer() : null) : null;
      if (source && original) {
        const out = await fillBoqFile(original, source, quote); bytes = out.bytes;
        note = `Your prices are in the client’s file, with a summary sheet added${out.extra ? `. ${out.extra} ${out.extra === 1 ? 'line' : 'lines'} of yours that their file does not have ${out.extra === 1 ? 'is' : 'are'} listed there` : ''}. Open it in Excel to check their totals.`;
      } else { bytes = await newBoqFile(quote); if (inLayout) note = 'The client’s file could not be found, so this is a new file in Myla’s layout.'; }
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a'); a.href = url; a.download = `${(source?.name.replace(/\.[a-z0-9]{3,4}$/i, '') || draft.name || 'Quotation').replace(/[\\/:*?"<>|]+/g, ' ').trim()} priced.xlsx`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.push({ tone: 'success', title: 'Excel file ready', description: note || undefined });
    } catch { toast.push({ tone: 'error', title: 'Could not make the Excel file', description: 'Please try again.' }); }
    finally { setBusy(false); }
  }
  function imported(b: ImportedBoq) {
    boqFile.current = b.source.fileId ? null : b.file;
    setDraft(d => ({ ...d, items: b.lines, boqSource: JSON.stringify(b.source), submissionReviewed: false, name: d.name || b.title || b.file.name.replace(/\.[a-z0-9]{3,4}$/i, '').replace(/[_-]+/g, ' ').slice(0, 160),
      ...(b.clientId && !d.clientId ? { clientId: b.clientId } : {}), ...(b.currency ? { currency: b.currency } : {}), ...(b.markup !== undefined ? { markup: b.markup } : {}) }));
    setErrors({}); setBoqNow(true); setView('quote'); window.scrollTo({ top: 0 });
    toast.push({ tone: 'success', title: `${b.lines.length} lines imported`, description: b.markup === 0 ? 'The prices are the ones in the document, with no markup added.' : 'Check the unit costs, then set the markup.' });
  }

  if (view === 'import') return <BoqImport org={org} canRead={!!meta && canUseQuotationAI(meta.role, meta.config) && aiSubscriptionAllowed(meta.billing?.status)} replaces={hasWork ? draft.items.length : 0} onCancel={() => setView('quote')} onImport={imported}/>;

  const state = saving ? 'Saving…' : failed ? 'Not saved' : !recordId ? 'Not saved yet' : dirty ? (auto ? 'Saving…' : 'Changes not saved') : 'Saved';
  const canAccept = !!recordId && !awarded && ['DRAFT', 'INTERNAL_REVIEW', 'SUBMITTED'].includes(draft.status);
  const errorList = [...new Set(Object.values(errors))];
  const statuses = (RESOURCE_MAP.estimates.statusOptions || []).filter(s => s !== 'AWARDED' || awarded);
  const depositText = [deposit ? `Deposit ${deposit}%` : '', draft.retentionPct ? `retention ${draft.retentionPct}%` : '', draft.scope.trim() ? 'inclusions' : ''].filter(Boolean).join(', ') || 'None yet';

  const aside = <aside className="space-y-4">
      <Card className="space-y-3 p-4 text-[14px]"><h2 className="text-[16px] font-semibold text-ink-900 dark:text-white">Price</h2>
        <fieldset disabled={awarded} className="grid grid-cols-2 gap-3"><Percent label="Markup" max={1000} value={draft.markup} onChange={v => set('markup', v)}/><Percent label="Contingency" value={draft.contingencyPct || 0} onChange={v => set('contingencyPct', v)}/></fieldset>
        <Row label="Cost" value={m(price.cost)}/><Row label="Profit" value={m(price.profit)}/>{price.contingency > 0 && <Row label={`Contingency, ${draft.contingencyPct}%`} value={m(price.contingency)}/>}
        <p className="flex flex-wrap justify-between gap-x-3 border-t divider pt-3 text-[16px] font-semibold text-ink-900 dark:text-white"><span>Quotation total</span><span className="tabular-nums">{m(price.total)}</span></p>
        <p className="text-[13px] muted">The client never sees the cost or markup.</p></Card>
      <Card className="space-y-3 p-4 text-[14px]"><h2 className="text-[16px] font-semibold text-ink-900 dark:text-white">Client copy</h2>
        <Field label="Show prices" fieldKey="clientPrices"><select disabled={awarded} className="select text-[14px]" value={draft.clientPrices || 'LINES'} onChange={e => set('clientPrices', e.target.value as ClientPriceView)}>{CLIENT_PRICE_VIEWS.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}</select></Field>
        <button type="button" className={textLink} onClick={() => setPanel('preview')}><Icon name="Eye" size={16}/>Preview the quotation</button></Card>
      <Card className="text-[14px]"><button type="button" aria-expanded={terms} onClick={() => setTerms(v => !v)} className="flex w-full items-start gap-2 p-4 text-left"><Icon name={terms ? 'ChevronDown' : 'ChevronRight'} size={16} className="mt-0.5 shrink-0 muted"/><span><span className="font-semibold text-ink-900 dark:text-white">Terms</span> <span className="muted">{depositText}</span></span></button>
        {terms && <fieldset disabled={awarded} className="space-y-3 px-4 pb-4"><div className="grid grid-cols-2 gap-3"><Percent label="Deposit" value={deposit} onChange={v => set('depositPct', v)}/><Percent label="Retention" value={draft.retentionPct || 0} onChange={v => set('retentionPct', v)}/></div>
          <Field label="Included and not included" fieldKey="scope" error={errors.scope}><textarea className="input !h-auto min-h-40 py-2 text-[14px] leading-relaxed" maxLength={3000} value={draft.scope} onChange={e => set('scope', e.target.value)}/></Field>
          <div className="flex flex-wrap gap-2">{TERMS.filter(t => !draft.scope.includes(t.text)).map(t => <Button key={t.label} size="sm" icon="Plus" type="button" onClick={() => set('scope', draft.scope.trim() ? `${draft.scope.trim()}\n${t.text}` : t.text)}>{t.label}</Button>)}</div></fieldset>}</Card>
    </aside>;

  return <div className="space-y-5 pb-20 lg:pb-0">
    <div>
      <button type="button" onClick={leave} className="inline-flex min-h-11 items-center gap-2 text-[14px] muted hover:underline sm:min-h-0"><Icon name="ArrowLeft" size={15}/>Quotations</button>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><div className="flex flex-wrap items-center gap-2.5"><h1 className="page-title min-w-0 break-words">{draft.name || 'New quotation'}</h1><Badge tone={toneFor(draft.status)}>{statusLabel(draft.status)}</Badge>{unpriced > 0 && <Badge tone="amber">{unpriced} {unpriced === 1 ? 'line' : 'lines'} without a price</Badge>}</div>
          <p role="status" className={`mt-1.5 text-[14px] ${failed ? 'text-red-700 dark:text-red-300' : 'muted'}`}>{[row?.number, state].filter(Boolean).join(' · ')}{failed && `. ${failed}`}</p></div>
        <div className="flex flex-wrap items-center gap-2">
          {(!recordId || (dirty && !auto) || failed) && !awarded && <Button loading={saving || moving || addingClient} onClick={() => isDraft ? void go('') : setConfirming('save')}>{recordId ? 'Save changes' : 'Save draft'}</Button>}
          {canAccept && <Button icon="Check" disabled={addingClient} onClick={() => void go('accept')}>Client accepted</Button>}
          {!awarded && ['DRAFT', 'INTERNAL_REVIEW', 'SUBMITTED'].includes(draft.status) && <Button variant="primary" icon="Send" disabled={addingClient} onClick={() => void go('send')}>{draft.status === 'SUBMITTED' ? 'Send again' : 'Send to client'}</Button>}
          {boqNow && <Button icon="Download" loading={busy} className="max-sm:hidden" onClick={() => void exportExcel()}>Export to Excel</Button>}
          <ActionMenu label="More for this quotation" items={[
            { label: 'Export to Excel', icon: 'FileSpreadsheet', onSelect: () => void exportExcel() },
            ...(recordId && !dirty ? [{ label: 'Download PDF', icon: 'Download', href: orgApi(org, `pdf/estimates/${encodeURIComponent(recordId)}`), download: true }] : []),
            ...(recordId && isDraft ? [{ label: 'Mark as sent', icon: 'CheckCircle2', onSelect: () => { const { submissionReviewed: _r, ...missing } = quoteReadiness(draft); if (Object.keys(missing).length) { setErrors(missing); if (missing.scope) setTerms(true); } else setConfirming('sent'); } }] : []),
            ...(templates?.canWrite ? [{ label: 'Save as a template', icon: 'Save', onSelect: () => { setTemplateName(draft.name); setPanel('template'); } }] : []),
          ]}/>
        </div>
      </div>
    </div>

    {awarded && <p className="rounded-lg border divider bg-slate-50 p-3 text-[14px] dark:bg-ink-900">The client accepted this quotation, so it can no longer be changed. Add extra work to the job as a variation.</p>}
    {errorList.length > 0 && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-[14px] text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200"><p className="font-semibold">Before this can go on</p><ul className="mt-1 list-disc space-y-0.5 pl-5">{errorList.map(e => <li key={e}>{e}</li>)}</ul></div>}

    <div className={`grid min-w-0 items-start gap-5 ${boqNow ? '' : 'xl:grid-cols-[minmax(0,1fr)_290px]'}`}>
      <div className="min-w-0 space-y-4">
        <Card className="p-4">
          <fieldset disabled={awarded} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1.1fr_0.8fr]">
            <Field label="Client" error={errors.clientId}>{!meta || resourceFullyEnabled(config, 'clients') ? <SearchSelect org={org} resource="clients" value={draft.clientId} onChange={v => set('clientId', v)} label="Client" placeholder="Search or add a client" createNoun="client"
              onCreate={async name => { setAddingClient(true); try { const r = await apiSend(orgApi(org, 'records/clients'), 'POST', { name, status: 'PROSPECT', paymentTerms: 30 }); qc.invalidateQueries({ queryKey: ['meta', org] }); return { value: r.row.id, label: r.row.name || name }; } finally { setAddingClient(false); } }}/> : <p className="text-[13px] muted">Turn on Clients in Settings to choose one.</p>}</Field>
            <Field label="Quotation title" fieldKey="name" error={errors.name}><input className="input text-[14px]" maxLength={160} value={draft.name} onChange={e => set('name', e.target.value)} placeholder="Moyo house, Greendale"/></Field>
            <Field label="Valid until" fieldKey="validUntil" error={errors.validUntil}>{draft.noExpiry ? <p className="py-2 text-[14px] muted">No expiry</p> : <input className="input text-[14px]" type="date" value={draft.validUntil || ''} onChange={e => set('validUntil', e.target.value)}/>}</Field>
          </fieldset>
          <button type="button" aria-expanded={details} onClick={() => setDetails(v => !v)} className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-[14px] muted hover:underline sm:min-h-0"><Icon name={details ? 'ChevronDown' : 'ChevronRight'} size={15}/>More details</button>
          {details && <fieldset disabled={awarded} className="mt-3 grid gap-4 border-t divider pt-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Quotation date" fieldKey="submittedDate" error={errors.submittedDate}><input className="input" type="date" value={draft.submittedDate} onChange={e => set('submittedDate', e.target.value)}/></Field>
            <Field label="Currency" fieldKey="currency"><select className="select" value={draft.currency} onChange={e => set('currency', e.target.value)}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Type of work" fieldKey="workType"><select className="select" value={draft.workType} onChange={e => set('workType', e.target.value)}>{PROJECT_TYPES.map(t => <option key={t}>{t}</option>)}</select></Field>
            <Field label="Revision" fieldKey="revision"><input className="input" type="number" min="0" step="1" value={draft.revision} onChange={e => set('revision', Math.max(0, Math.round(Number(e.target.value) || 0)))}/></Field>
            {resourceFullyEnabled(config, 'leads') && <Field label="Enquiry"><SearchSelect org={org} resource="leads" value={draft.leadId} onChange={v => set('leadId', v)} label="Enquiry" placeholder="Search enquiries"/></Field>}
            {recordId && <Field label="Status" fieldKey="status"><select className="select" value={draft.status} onChange={e => e.target.value === 'SUBMITTED' && isDraft ? setConfirming('sent') : set('status', e.target.value)}>{statuses.map(s => <option key={s} value={s}>{statusLabel(s)}</option>)}</select></Field>}
            <label className="flex items-center gap-2 text-[14px] sm:col-span-2 lg:col-span-3"><input type="checkbox" checked={draft.noExpiry === true} onChange={e => setDraft(d => ({ ...d, submissionReviewed: false, noExpiry: e.target.checked, validUntil: e.target.checked ? '' : localDay(30, d.submittedDate || undefined) }))}/>This quotation has no expiry date</label>
          </fieldset>}
        </Card>

        <QuoteSections org={org} lines={draft.items} onChange={items => set('items', items)} markup={draft.markup} currency={draft.currency} boq={boqNow} recordId={recordId} disabled={awarded} key={boqNow ? 'boq' : 'list'} aside={boqNow ? aside : undefined}
          extra={<><button type="button" className={textLink} onClick={() => setView('import')}><Icon name="FileUp" size={16}/>Import a BOQ or quotation</button>
            <button type="button" className={textLink} onClick={() => setPanel('start')}><Icon name="Copy" size={16}/>Start from an earlier quotation</button>
            {!recordId && !hasWork && meta && canUseQuotationAI(meta.role, meta.config) && aiSubscriptionAllowed(meta.billing?.status) && <Link className={textLink} href={`/${org}/ai-assistant`}><Icon name="Sparkles" size={16}/>Draft it with Myla</Link>}</>}/>
        {errors.items && <p className="text-[13px] text-red-700 dark:text-red-300">{errors.items}</p>}
        {draft.items.length > MAX_ITEM_LINES && <p role="alert" className="text-[13px] text-red-700 dark:text-red-300">One quotation holds up to {MAX_ITEM_LINES.toLocaleString('en-US')} lines.</p>}
      </div>

      {!boqNow && aside}
    </div>

    <Drawer open={panel === 'preview'} onClose={() => setPanel('')} title="What the client sees" width="max-w-2xl"><div className="p-5"><QuotePreview draft={draft} clientLabel={clientLabel} orgName={company.displayName} depositPct={deposit}/></div></Drawer>
    <QuoteStart org={org} open={panel === 'start'} hasWork={hasWork} onClose={() => setPanel('')} onUse={(payload, from) => {
      setDraft(d => ({ ...quoteDraftFromTemplate({ id: '', name: from, description: '', payload }, d), name: d.name || payload.name }));
      boqFile.current = null; setErrors({}); setPanel(''); setBoqNow(payload.items.length > 60); }}/>
    <Drawer open={panel === 'template'} onClose={() => setPanel('')} title="Save as a template" subtitle="Keeps the sections, lines, costs and terms for the next quotation. The client and dates are left out."
      footer={<div className="flex justify-end gap-2"><Button onClick={() => setPanel('')}>Cancel</Button><Button variant="primary" loading={busy} disabled={templateName.trim().length < 2} onClick={saveTemplate}>{templates?.templates.some(t => t.name.toLowerCase() === templateName.trim().toLowerCase()) ? 'Update template' : 'Save template'}</Button></div>}>
      <div className="p-4"><Field label="Template name" fieldKey="templateName"><input className="input" maxLength={80} value={templateName} onChange={e => setTemplateName(e.target.value)}/></Field></div></Drawer>
    {recordId && row && <SendDocument org={org} resource="estimates" row={row} open={panel === 'send'} onClose={async () => { setPanel(''); try { const r = await apiGet(orgApi(org, `records/estimates/${recordId}`)); if (r.row) { setRow(r.row); const d = quoteDraftFromRow(r.row); setDraft(d); setSaved(JSON.stringify(d)); } } catch { /* the page keeps what it had */ } }} onEdit={() => setPanel('')}/>}
    {recordId && row && <ClientAccepted org={org} uses={r => resourceFullyEnabled(config, r)} quote={row} draft={draft} total={price.total} depositPct={deposit} open={panel === 'accept'} onClose={() => setPanel('')}/>}
    <ConfirmDialog safe open={!!confirming} onClose={() => setConfirming('')} loading={saving} onConfirm={confirmSave} title={confirming === 'sent' ? `Mark as sent at ${m(price.total)}?` : 'Save changes to a sent quotation?'}
      description={confirming === 'sent' ? 'Use this when you gave the client the quotation yourself. It confirms that you checked the work, the terms and the amount.' : `The client may already have the earlier copy, so send it again after you save. This confirms that you checked the work, the terms and the total of ${m(price.total)}.`} confirmLabel={confirming === 'sent' ? 'Mark as sent' : 'Save changes'}/>
    <ConfirmDialog {...guard.dialog}/>
  </div>;
}

const Row = ({ label, value }: { label: string; value: string }) => <p className="flex justify-between gap-3"><span className="muted">{label}</span><span className="font-semibold tabular-nums">{value}</span></p>;
function Percent({ label, value, onChange, max = 100 }: { label: string; value: number; onChange: (v: number) => void; max?: number }) {
  return <label className="block"><span className="label">{label}</span><span className="relative block"><input className="input pr-8 text-[14px] tabular-nums" type="number" inputMode="decimal" min="0" max={max} step="any" value={value || ''} placeholder="0" onChange={e => onChange(Math.min(max, Math.max(0, Number(e.target.value) || 0)))}/><span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 muted">%</span></span></label>;
}
