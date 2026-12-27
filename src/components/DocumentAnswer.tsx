'use client';
/* What Myla found in a file: the facts, what to check, and the one or two places
 * the work can go next. Nothing is saved until the person saves it there. */
import { useState } from 'react';
import Link from '@/components/AppLink';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { apiGet, orgApi, PAGE_META } from '@/lib/client';
import { canUseQuotationAI } from '@/lib/ai-quotation';
import { canCapability, canWrite } from '@/lib/catalog';
import { fileUnderJob, handOver } from '@/lib/doc-client';
import { DOC_KIND_LABELS, docBill, docOrder, docQuote, type DocRead, type DocSummary } from '@/lib/doc-read';
import { date, money } from '@/lib/format';
import { resourceFullyEnabled } from '@/lib/module-visibility';
import { Button, Card, Icon } from './ui';
import SearchSelect from './SearchSelect';

export default function DocumentAnswer({ org, doc, read, files, onAgain }: { org: string; doc: DocSummary; read?: DocRead; files?: File[]; onAgain?: () => void }) {
  const router = useRouter();
  const { data: meta } = useQuery<any>({ queryKey: ['meta', org], queryFn: () => apiGet(orgApi(org, PAGE_META)) });
  const [all, setAll] = useState(false), [job, setJob] = useState(''), [filing, setFiling] = useState<'' | 'busy' | 'done' | 'failed'>('');
  const config = meta?.config || { resources: [], modules: [] };
  const may = (r: string) => !!meta && resourceFullyEnabled(config, r) && canWrite(meta.role, r) && canCapability(meta.role, 'records.create');
  const m = (v: number) => money(v, doc.currency || meta?.org?.baseCurrency || 'USD');
  const ids = doc.files.flatMap(f => f.id || []);
  // The likeliest next step comes first; the others stay one tap away.
  const steps = [
    { key: 'quote', label: 'Open as a quotation', icon: 'FileText', on: !!meta && canUseQuotationAI(meta.role, config), first: ['boq', 'quotation', 'other'], go: () => { handOver('quote', docQuote(read!, meta.org?.baseCurrency || 'USD'), ids.length ? undefined : files?.[0]); router.push(`/${org}/quotes/new`); } },
    { key: 'order', label: 'Create an order', icon: 'ShoppingCart', on: may('purchaseOrders'), first: ['supplier_quotation'], go: () => { handOver('purchaseOrders', docOrder(read!)); router.push(`/${org}/m/purchaseOrders?new=1`); } },
    { key: 'bill', label: 'Create a supplier bill', icon: 'Receipt', on: may('apBills'), first: ['supplier_bill', 'receipt'], go: () => { handOver('apBills', docBill(read!)); router.push(`/${org}/m/apBills?new=1`); } },
  ].filter(s => s.on && (s.first.includes(doc.kind) || s.key === 'quote' || ['supplier_quotation', 'supplier_bill'].includes(doc.kind))).sort((x, y) => Number(y.first.includes(doc.kind)) - Number(x.first.includes(doc.kind)));
  const facts: [string, string][] = [
    ['Document', DOC_KIND_LABELS[doc.kind].replace(/^./, c => c.toUpperCase())], ['From', doc.from], ['For', doc.to], ['Number', doc.number], ['Date', doc.date ? date(doc.date) : ''],
    ['Lines', doc.lineCount ? doc.lineCount.toLocaleString('en-US') : ''], ['Lines come to', doc.priced ? m(doc.sum) : ''], ['Tax', doc.tax ? m(doc.tax) : ''], ['Document total', doc.total !== null ? m(doc.total) : ''],
  ];
  const sections = doc.sections.filter(s => s.name);
  const link = 'font-semibold text-brand-800 hover:underline dark:text-brand-300';
  async function fileIt(id: string) { setJob(id); if (!id) return; setFiling('busy'); try { await fileUnderJob(org, ids, id); setFiling('done'); } catch { setFiling('failed'); } }

  return <Card className="space-y-4 p-4 sm:p-5">
    <dl className="grid grid-cols-2 gap-x-5 gap-y-3 text-[15px] sm:grid-cols-3">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-sm muted">{k}</dt><dd className="break-words font-semibold text-ink-900 dark:text-white">{v}</dd></div>)}</dl>
    {sections.length > 1 && <details className="text-[15px]"><summary className="min-h-10 cursor-pointer font-semibold">{sections.length} sections</summary><ul className="divide-y divider">{sections.map((s, i) => <li key={i} className="flex justify-between gap-4 py-2"><span className="min-w-0 break-words">{s.name}</span><span className="shrink-0 tabular-nums muted">{s.lines} {s.lines === 1 ? 'line' : 'lines'}{s.sum ? ` · ${m(s.sum)}` : ''}</span></li>)}</ul></details>}
    {doc.checks.length > 0 && <section aria-label="To check" className="rounded-lg bg-amber-50 p-3.5 text-[15px] text-amber-950 dark:bg-amber-500/10 dark:text-amber-100"><h3 className="font-semibold">To check, {doc.checks.length}</h3>
      <ul className="mt-1.5 space-y-1.5">{(all ? doc.checks : doc.checks.slice(0, 4)).map((c, i) => <li key={i} className="break-words"><span className="font-semibold">{c.title}.</span> {c.detail}</li>)}</ul>
      {doc.checks.length > 4 && <button type="button" className="mt-1.5 min-h-10 font-semibold underline" onClick={() => setAll(v => !v)}>{all ? 'Show fewer' : `Show all ${doc.checks.length}`}</button>}</section>}
    {doc.lineCount > 0 && steps.length > 0 && (read ? <div className="flex flex-wrap items-center gap-2.5">{steps.map((s, i) => <Button key={s.key} variant={i ? undefined : 'primary'} icon={s.icon} className="h-11 w-full !rounded-lg px-4 !text-[15px] sm:w-auto" onClick={s.go}>{s.label}</Button>)}<span className="text-sm muted">You check it there before you save.</span></div>
      : onAgain && <Button className="h-11 !rounded-lg px-4 !text-[15px]" icon="RefreshCw" onClick={onAgain}>Read it again to use its lines</Button>)}
    <div className="space-y-2 border-t divider pt-3 text-[15px]">{ids.length ? <>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1"><Icon name="FolderCheck" size={16} className="shrink-0 text-emerald-600 dark:text-emerald-400"/><span className="muted">Kept in Documents:</span>{doc.files.map(f => <Link key={f.id} className={`${link} min-w-0 break-all`} href={`/${org}/m/documents?open=${encodeURIComponent(f.recordId || '')}`}>{f.name}</Link>)}</p>
      {read && meta && resourceFullyEnabled(config, 'projects') && (filing === 'done' ? <p role="status" className="muted">Filed under the job. Clients cannot see it.</p>
        : <div className="max-w-sm"><span className="label">Which job is it for? (optional)</span><SearchSelect org={org} resource="projects" value={job} onChange={v => void fileIt(v)} label="Job" placeholder="Search jobs"/>{filing === 'failed' && <p role="alert" className="mt-1 text-sm text-red-700 dark:text-red-300">The file could not be moved. It is still in Documents.</p>}</div>)}
    </> : <p className="muted">Your role cannot add to Documents, so this file is only kept if you save a quotation from it.</p>}</div>
  </Card>;
}
