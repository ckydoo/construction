'use client';
/* One list of every paper that runs out, soonest first. */
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import ActionMenu, { type MenuAction } from '@/components/ActionMenu';
import { useToast } from '@/components/Providers';
import { Badge, Button, Card, Drawer, EmptyState, Field, Skeleton } from '@/components/ui';
import { apiGet, apiSend, orgApi, refusedFields } from '@/lib/client';
import { UNFILED } from '@/lib/document-folders';
import { date } from '@/lib/format';
import { MAX_FILE_BYTES } from '@/lib/files';
import { SOON_DAYS, needsRenewal, paperHeadline, paperIdeas, timeLeft, type Paper } from '@/lib/papers';
import { localDay } from '@/lib/quote-studio';
import { userMessage } from '@/lib/user-message';

type Data = { papers: Paper[]; files: Record<string, { id: string; name: string }>; canEdit: string[]; canAdd: boolean; zimbabwe: boolean };
const TONE = { expired: 'red', soon: 'amber', ok: 'green', none: 'slate' } as const;

export default function PapersPage() {
  const { org } = useParams<{ org: string }>();
  const { data, error, refetch } = useQuery<Data>({ queryKey: ['papers', org], queryFn: () => apiGet(orgApi(org, 'papers')) });
  const [open, setOpen] = useState<{ paper?: Paper; name?: string } | null>(null), [group, setGroup] = useState('');
  if (error) return <Card className="p-5"><p role="alert" className="mb-3 text-sm">{userMessage(error as any, 'The list could not be loaded.')}</p><Button onClick={() => void refetch()}>Try again</Button></Card>;
  if (!data) return <Skeleton className="h-72"/>;
  const groups = Array.from(new Set(data.papers.map(p => p.group))), shown = data.papers.filter(p => !group || p.group === group);
  const urgent = data.papers.filter(needsRenewal), own = data.papers.filter(p => p.resource === 'documents').map(p => p.paper.toLowerCase());
  const missing = data.canAdd ? paperIdeas(data.zimbabwe).filter(x => !own.includes(x.toLowerCase())) : [];
  const sections: [string, Paper[]][] = [['Renew now', shown.filter(p => p.state === 'expired')], [`Running out within ${SOON_DAYS} days`, shown.filter(p => p.state === 'soon')], ['In date', shown.filter(p => p.state === 'ok' || p.state === 'none')]];
  return <div className="space-y-6" data-testid="papers">
    <div className="flex flex-wrap items-center justify-between gap-3"><p className="min-w-0 text-sm muted">{urgent.length ? <span className="font-semibold text-ink-900 dark:text-white">{paperHeadline(urgent)}.</span> : data.papers.length ? 'All papers are in date.' : ''} Myla tells you {SOON_DAYS} days and 7 days before a paper runs out.</p>
      {data.canAdd && <Button variant="primary" icon="Plus" onClick={() => setOpen({})}>Add a paper</Button>}</div>
    {groups.length > 1 && <div className="flex flex-wrap gap-2" role="group" aria-label="Whose papers">{['', ...groups].map(g => <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(g)} className={`min-h-9 rounded-full border px-3.5 text-[13px] font-medium ${group === g ? 'border-ink-900 bg-ink-900 text-white dark:border-white dark:bg-white dark:text-ink-900' : 'divider'}`}>{g || 'All'}</button>)}</div>}
    {!data.papers.length && <Card><EmptyState icon="Clock" title="No papers with dates yet" description="Add your tax clearance, registrations and insurance. Dates on subcontractors, suppliers, plant and staff certificates show here too."/></Card>}
    {sections.filter(([, rows]) => rows.length).map(([label, rows]) => <section key={label}><h2 className="mb-2.5 text-[17px] font-semibold text-ink-900 dark:text-white">{label}</h2><Card className="divide-y divider">{rows.map(p => {
      const file = data.files[p.id], may = data.canEdit.includes(p.resource);
      const items: MenuAction[] = [...(file ? [{ label: 'Open the file', icon: 'FileText', href: orgApi(org, `files/${file.id}`), download: true }] : []), { label: p.resource === 'documents' ? 'Open the record' : 'Open the full record', icon: 'ExternalLink', href: `/${org}/m/${p.resource}?open=${encodeURIComponent(p.id)}` }];
      return <div key={p.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm sm:px-5"><span className="min-w-0 basis-full sm:flex-1 sm:basis-0"><span className="break-words font-medium text-ink-900 dark:text-white">{p.paper}</span><span className="block break-words text-[13px] muted">{[p.holder || p.group, p.number, p.expires && `${p.state === 'expired' ? 'expired' : 'expires'} ${date(p.expires)}`].filter(Boolean).join(' · ')}</span></span>
        <Badge tone={TONE[p.state]}>{timeLeft(p.days, p.state)}</Badge><span className="ml-auto flex items-center gap-1 sm:ml-0">{may && <Button size="sm" onClick={() => setOpen({ paper: p })}>{p.state === 'none' ? 'Add a date' : 'Renew'}</Button>}<ActionMenu variant="ghost" label={`More for ${p.paper}${p.holder ? `, ${p.holder}` : ''}`} title={p.paper} items={items}/></span></div>; })}</Card></section>)}
    {missing.length > 0 && !group && <section><h2 className="mb-1 text-[17px] font-semibold text-ink-900 dark:text-white">Papers builders are often asked for</h2><p className="mb-2.5 text-[13px] muted">Add the ones you have. Skip the rest.</p><div className="flex flex-wrap gap-2">{missing.map(name => <Button key={name} size="sm" icon="Plus" onClick={() => setOpen({ name })}>{name}</Button>)}</div></section>}
    {open && <PaperForm key={open.paper?.key || open.name || 'new'} org={org} data={data} paper={open.paper} name={open.name} onClose={() => setOpen(null)}/>}
  </div>;
}

function PaperForm({ org, data, paper, name, onClose }: { org: string; data: Data; paper?: Paper; name?: string; onClose: () => void }) {
  const qc = useQueryClient(), toast = useToast(), own = !paper || paper.resource === 'documents', old = paper && data.files[paper.id];
  const [f, setF] = useState({ name: name || '', number: paper?.number || '', expires: '' }), [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const set = (patch: Partial<typeof f>) => { setF(x => ({ ...x, ...patch })); setError(''); };
  async function save() {
    if (!paper && !f.name.trim()) return setError('Write what the paper is.');
    if (paper && !f.expires) return setError('Choose the new expiry date.');
    if (file && file.size > MAX_FILE_BYTES) return setError('The file is larger than 12 MB.');
    setBusy(true); setError('');
    try {
      const status = paper?.resource === 'certifications' ? { status: 'VALID' } : paper?.resource === 'permits' ? { status: 'ACTIVE' } : {};
      const saved: any = paper ? await apiSend(orgApi(org, `records/${paper.resource}/${paper.id}`), 'PATCH', { [paper.field]: f.expires, ...(own ? { drawingNo: f.number } : {}), ...(f.expires >= localDay() ? status : {}) })
        : await apiSend(orgApi(org, 'records/documents'), 'POST', { name: f.name.trim(), type: 'Company paper', drawingNo: f.number.trim(), expiryDate: f.expires || null, status: 'CURRENT' });
      let missed = '';
      if (file) {
        const form = new FormData();
        for (const [k, v] of Object.entries({ recordId: paper?.id || saved.row.id, resource: 'documents', folderKey: UNFILED, ...(old ? { supersedesId: old.id } : {}) })) form.append(k, v);
        form.append('file', file);
        try { const r = await fetch(orgApi(org, 'files'), { method: 'POST', body: form }); if (!r.ok) missed = userMessage({ message: (await r.json().catch(() => ({}))).error, status: r.status }, 'Please try again.'); } catch { missed = 'Please try again.'; }
      }
      await qc.invalidateQueries(); onClose();
      toast.push({ tone: 'success', title: paper ? 'New date saved' : 'Paper added' });
      if (missed) toast.push({ tone: 'error', title: 'The date is saved, but the file was not', description: `${missed} Open the record to add the file.` });
    } catch (e: any) { setError(refusedFields(e) || userMessage(e, 'This could not be saved. Please try again.')); setBusy(false); }
  }
  return <Drawer open onClose={() => !busy && onClose()} title={paper ? paper.state === 'none' ? 'Add a date' : 'Renew' : 'Add a paper'} subtitle={paper ? [paper.paper, paper.holder].filter(Boolean).join(', ') : 'One of your company’s papers'}
    footer={<div className="flex flex-wrap justify-end gap-2"><Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => void save()}>Save</Button></div>}>
    <div className="space-y-4 p-4 text-[14px]">{error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200">{error}</p>}
      {!paper && <Field label="Paper" required fieldKey="name"><input className="input text-[14px]" list="paper-ideas" maxLength={120} value={f.name} onChange={e => set({ name: e.target.value })}/><datalist id="paper-ideas">{paperIdeas(data.zimbabwe).map(x => <option key={x} value={x}/>)}</datalist></Field>}
      <Field label={paper && paper.state !== 'none' ? 'New expiry date' : 'Expiry date'} required={!!paper} fieldKey="expires" hint={paper?.expires ? `The old one ${paper.state === 'expired' ? 'ran out' : 'runs out'} on ${date(paper.expires)}.` : paper ? undefined : 'Leave empty if it does not run out.'}><input className="input text-[14px]" type="date" value={f.expires} onChange={e => set({ expires: e.target.value })}/></Field>
      {f.expires && f.expires < localDay() && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-100">This date has already passed, so the paper will show as run out.</p>}
      {own && <><Field label="Certificate number" fieldKey="number"><input className="input text-[14px]" maxLength={80} value={f.number} onChange={e => set({ number: e.target.value })}/></Field>
        <Field label={old ? 'New copy' : 'Copy of the paper'} fieldKey="file" hint={old ? 'The old copy is kept as an earlier version.' : 'A PDF or photo, up to 12 MB. You can add it later.'}><input className="input h-auto py-2 text-[14px]" type="file" accept=".pdf,image/*,.doc,.docx" onChange={e => { setFile(e.target.files?.[0] || null); setError(''); }}/></Field>
        {!paper && <p className="muted">Only owners and admins can see your company’s papers.</p>}</>}
    </div></Drawer>;
}
