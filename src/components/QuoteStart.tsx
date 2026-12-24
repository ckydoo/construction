'use client';
/* Start from work priced before: an earlier quotation, a saved template or one
 * of the built-in packages. */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ConfirmDialog, Drawer, Icon, Skeleton } from './ui';
import ActionMenu from './ActionMenu';
import SearchSelect from './SearchSelect';
import { useToast } from './Providers';
import { apiGet, apiSend, orgApi } from '@/lib/client';
import { userMessage } from '@/lib/user-message';
import { BUILT_IN_QUOTE_TEMPLATES, quoteDraftFromRow, templatePayloadFromDraft, type QuoteTemplate, type QuoteTemplatePayload } from '@/lib/quote-studio';

export type TemplateData = { templates: QuoteTemplate[]; starters: QuoteTemplate[]; canWrite: boolean };
export const useQuoteTemplates = (org: string, enabled = true) => useQuery<TemplateData>({ queryKey: ['quote-templates', org], queryFn: () => apiGet(orgApi(org, 'quote-templates')), enabled });

export default function QuoteStart({ org, open, hasWork, onClose, onUse }: { org: string; open: boolean; hasWork: boolean; onClose: () => void; onUse: (p: QuoteTemplatePayload, from: string) => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const { data, isLoading } = useQuoteTemplates(org, open);
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ payload: QuoteTemplatePayload; from: string } | null>(null);
  const [removing, setRemoving] = useState<QuoteTemplate | null>(null);
  const use = (payload: QuoteTemplatePayload, from: string) => hasWork ? setPending({ payload, from }) : onUse(payload, from);
  async function earlier(id: string) {
    if (!id) return;
    setLoading(true);
    try { const r = await apiGet(orgApi(org, `records/estimates/${encodeURIComponent(id)}`)); use(templatePayloadFromDraft(quoteDraftFromRow(r.row)), r.row.name || r.row.number || 'the earlier quotation'); }
    catch (e: any) { toast.push({ tone: 'error', title: 'Could not open that quotation', description: userMessage(e, 'Please try again.') }); }
    finally { setLoading(false); }
  }
  async function remove() {
    setBusy(true);
    try { await apiSend(orgApi(org, 'quote-templates'), 'POST', { action: 'delete', id: removing!.id }); await qc.invalidateQueries({ queryKey: ['quote-templates', org] }); }
    catch (e: any) { toast.push({ tone: 'error', title: 'Could not remove the template', description: userMessage(e, 'Please try again.') }); }
    finally { setBusy(false); setRemoving(null); }
  }
  const row = (t: QuoteTemplate) => <li key={t.id} className="flex items-center gap-1 pr-2"><button type="button" onClick={() => use(t.payload, t.name)} className="min-w-0 flex-1 px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-ink-800">
    <span className="block text-[15px] font-semibold text-ink-900 dark:text-white">{t.name}</span><span className="block text-[13px] muted">{t.payload.items.length} {t.payload.items.length === 1 ? 'line' : 'lines'}{t.description ? ` · ${t.description}` : ''}</span></button>
    {!t.builtIn && data?.canWrite && <ActionMenu variant="ghost" label={`More for ${t.name}`} items={[{ label: 'Remove template', icon: 'Trash2', danger: true, onSelect: () => setRemoving(t) }]}/>}</li>;
  const list = (title: string, items: QuoteTemplate[]) => items.length > 0 && <section><h3 className="mb-2 text-[15px] font-semibold text-ink-900 dark:text-white">{title}</h3><ul className="divide-y divider rounded-lg border divider">{items.map(row)}</ul></section>;
  return <><Drawer open={open} onClose={onClose} title="Start from earlier work" subtitle="Copies the sections, lines, costs and terms. The client and dates stay as they are.">
    <div className="space-y-6 p-4">
      <section><h3 className="mb-2 text-[15px] font-semibold text-ink-900 dark:text-white">An earlier quotation</h3><SearchSelect org={org} resource="estimates" value="" onChange={earlier} disabled={loading} label="Earlier quotation" placeholder="Search by title or number"/></section>
      {isLoading ? <Skeleton className="h-24"/> : list('Your templates', data?.templates || [])}
      {list('Ready-made packages', BUILT_IN_QUOTE_TEMPLATES)}
      <p className="flex gap-2 text-[13px] muted"><Icon name="AlertCircle" size={15} className="mt-0.5 shrink-0"/>Prices may have changed since. Check the unit costs before you send the quotation.</p>
    </div></Drawer>
    <ConfirmDialog safe open={!!pending} onClose={() => setPending(null)} title="Replace the work in this quotation?" description={`The lines, markup and terms will be replaced with those from ${pending?.from}. The client and dates stay.`} confirmLabel="Replace" onConfirm={() => { onUse(pending!.payload, pending!.from); setPending(null); }}/>
    <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} loading={busy} title={`Remove “${removing?.name}”?`} description="Quotations already made from it are not changed." confirmLabel="Remove template" onConfirm={remove}/></>;
}
