'use client';
/* Add or change extra work on a job. The builder types what it costs; Myla adds
 * the markup, and the client sees only the price. */
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, ConfirmDialog, Drawer, Field, Icon } from './ui';
import QuoteLineRows from './QuoteLineRows';
import { textLink } from './QuoteSections';
import { useToast } from './Providers';
import { useUnsavedGuard } from './useUnsavedGuard';
import { apiSend, orgApi } from '@/lib/client';
import { normaliseLines } from '@/lib/financial';
import { money } from '@/lib/format';
import { quotePrice } from '@/lib/quote-pricing';
import { addLine } from '@/lib/quote-lines';
import type { QuoteLine } from '@/lib/quote-studio';
import { RESOURCE_MAP } from '@/lib/resources';
import { userMessage } from '@/lib/user-message';

const REASONS = RESOURCE_MAP.changeOrders.fields.find(f => f.key === 'reason')!.options!;
type Form = { name: string; reason: string; timeExtension: string; justification: string; markup: number; /** Work taken out of the contract. */ omit: boolean; items: QuoteLine[] };
const asQuoteLines = (raw: unknown): QuoteLine[] => normaliseLines(raw).map(({ source: _omit, ...l }) => ({ ...l, unitPrice: Math.abs(l.unitPrice), total: Math.abs(l.total), category: l.category || 'materials' }) as QuoteLine);

export default function VariationDrawer({ org, projectId, jobName, currency, contract, budget, markup, variation, costs, open, onClose, onSaved }: {
  org: string; projectId: string; jobName: string; currency: string; contract: number; budget: number | null; markup: number;
  /** Set when changing one that was saved before, with its own cost lines. */ variation?: any; costs?: any;
  open: boolean; onClose: () => void; onSaved: (row: any, sent: boolean) => void;
}) {
  const qc = useQueryClient(), toast = useToast();
  const [form, setForm] = useState<Form | null>(null), [start, setStart] = useState(''), [busy, setBusy] = useState(''), [problem, setProblem] = useState(''), [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!open) return;
    const lines = asQuoteLines(costs?.items?.length ? costs.items : variation?.items);
    const f: Form = { name: variation?.name || '', reason: variation?.reason || 'Client change', timeExtension: variation?.timeExtension ? String(variation.timeExtension) : '', justification: variation?.justification || '',
      markup: costs?.markup != null ? Number(costs.markup) : variation ? 0 : markup, omit: Number(variation?.amount) < 0, items: lines.length ? lines : addLine([], '') };
    setForm(f); setStart(JSON.stringify(f)); setProblem(''); setErrors({}); setBusy('');
  }, [open, variation?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const { requestClose, dialog } = useUnsavedGuard(open && !!form && JSON.stringify(form) !== start && !busy, onClose);
  const set = (patch: Partial<Form>) => { setForm(f => f && { ...f, ...patch }); setProblem(''); setErrors({}); };
  const m = (v: number) => money(v, currency);
  const price = quotePrice(form?.items || [], form?.markup, 0), sign = form?.omit ? -1 : 1;

  async function save(send: boolean) {
    if (!form) return;
    const bad: Record<string, string> = {};
    if (!form.name.trim()) bad.name = form.omit ? 'Say what is taken out.' : 'Say what the extra work is.';
    if (!(price.total > 0)) bad.items = form.omit ? 'Add the work and the price it was given.' : 'Add the work and what it costs.';
    else if (send && form.items.some(l => l.description.trim() && !(l.unitPrice > 0))) bad.items = 'Every line needs a unit cost before the client sees it.';
    if (Object.keys(bad).length) { setErrors(bad); return; }
    setBusy(send ? 'send' : 'save'); setProblem('');
    try {
      const r: any = await apiSend(orgApi(org, `projects/${projectId}/variations`), 'POST', { ...form, id: variation?.id, send });
      await qc.invalidateQueries();
      if (!send || !r.costSaved) toast.push({ tone: r.costSaved ? 'success' : 'error', title: send ? 'Variation ready to send' : 'Variation saved as a draft', description: r.costSaved ? undefined : 'Its cost could not be added to the job budget. Ask someone who manages budgets to add it.' });
      onSaved(r.row, send);
    } catch (e: any) { setProblem(userMessage(e, 'This variation could not be saved. Please try again.')); setBusy(''); }
  }

  return <><Drawer open={open} onClose={requestClose} width="max-w-3xl" title={variation ? 'Change variation' : 'Add a variation'} subtitle={jobName}
    footer={<div className="flex flex-wrap justify-end gap-2"><Button onClick={requestClose}>Cancel</Button><Button loading={busy === 'save'} disabled={!!busy} onClick={() => void save(false)}>Save draft</Button><Button variant="primary" icon="Send" loading={busy === 'send'} disabled={!!busy} onClick={() => void save(true)}>Send for approval</Button></div>}>
    {form && <div className="space-y-4 p-4 text-[14px]">
      {problem && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200">{problem}</p>}
      <Field label="Type" fieldKey="omit"><select className="select text-[14px]" value={form.omit ? 'omit' : 'add'} onChange={e => set({ omit: e.target.value === 'omit' })}><option value="add">Extra work</option><option value="omit">Work taken out of the contract</option></select></Field>
      <Field label="Description" fieldKey="name" required error={errors.name}><input className="input text-[14px]" maxLength={160} value={form.name} onChange={e => set({ name: e.target.value })} placeholder={form.omit ? 'Boundary wall left out' : 'Second water tank and stand'}/></Field>
      <div className="grid gap-4 sm:grid-cols-[1fr_170px_130px]">
        <Field label="Reason" fieldKey="reason"><select className="select text-[14px]" value={form.reason} onChange={e => set({ reason: e.target.value })}>{REASONS.map(r => <option key={r}>{r}</option>)}</select></Field>
        <Field label="Extra time (days)" fieldKey="timeExtension"><input className="input text-[14px]" type="number" inputMode="numeric" min="0" step="1" placeholder="0" value={form.timeExtension} onChange={e => set({ timeExtension: e.target.value })}/></Field>
        <Field label="Markup (%)" fieldKey="markup"><input className="input text-[14px]" type="number" inputMode="decimal" min="0" max="1000" step="any" placeholder="0" value={form.markup || ''} onChange={e => set({ markup: Math.max(0, Number(e.target.value) || 0) })}/></Field>
      </div>
      <Card className="px-3 py-3 sm:px-4"><QuoteLineRows org={org} rows={form.items.map((line, index) => ({ line, index }))} lines={form.items} onChange={items => set({ items: items.length ? items : addLine([], '') })} markup={form.markup} currency={currency} sections={[]}/>
        <button type="button" className={`${textLink} mt-1`} onClick={() => set({ items: addLine(form.items, '') })}><Icon name="Plus" size={16}/>Add a line</button></Card>
      {errors.items && <p role="alert" className="text-[13px] text-red-700 dark:text-red-300">{errors.items}</p>}
      <Card className="space-y-2.5 p-4">{[['This variation', m(sign * price.total)], ['Contract after approval', m(contract + sign * price.total)], ...(budget !== null ? [['Budget after approval', m(budget + sign * price.cost)]] : [])].map(([k, v]) =>
        <p key={k} className="flex justify-between gap-3"><span className="muted">{k}</span><span className="font-semibold tabular-nums">{v}</span></p>)}</Card>
      <Field label="Note for the client" fieldKey="justification"><textarea className="input !h-auto min-h-20 py-2 text-[14px]" maxLength={3000} value={form.justification} onChange={e => set({ justification: e.target.value })} placeholder={form.omit ? 'Why the work is left out' : 'Why the work is needed'}/></Field>
      <p className="muted">The client gets a link to approve it. {form.omit ? 'Use the same cost and markup as in the contract. Once approved, it comes off the contract and the budget, and claims take it off in step with the work.' : 'Once approved, it joins the contract, the budget and the next claim. They never see your cost or markup.'}</p>
    </div>}
  </Drawer><ConfirmDialog {...dialog}/></>;
}
