import { notFound } from 'next/navigation';
import QuotationView from '@/components/QuotationView';
import { DocumentList, DocumentProblemNote, DocumentSheets } from '@/components/DocumentPages';
import { canCapability, canDelete, canWrite } from '@/lib/catalog';
import { loadDocument } from '@/lib/document-model';
import { documentPages } from '@/lib/document-pdf';
import { documentLines } from '@/lib/financial';
import { buildScope } from '@/lib/access';
import { getRecord } from '@/lib/records';
import { requirePageModule } from '@/lib/page-modules';
import { round2, quotePrice } from '@/lib/quote-pricing';
import { RESOURCE_MAP } from '@/lib/resources';

export default async function QuotationPage({ params, searchParams }: { params: Promise<{ org: string; id: string }>; searchParams: Promise<{ send?: string }> }) {
  const { org, id } = await params;
  const { send } = await searchParams;
  const a = await requirePageModule(org, { resourceId: 'estimates' });
  const row: any = await getRecord(a.orgId, 'estimates', id, await buildScope(a));
  if (!row) notFound();
  const { doc, problem } = await loadDocument(a, 'estimates', id);
  // Priced as the quotation page prices it, so the two always show the same profit.
  const price = quotePrice(documentLines(row, RESOURCE_MAP.estimates), row.markup, row.contingencyPct);
  const total = doc?.total ?? (Number(row.total) || 0), contingency = Math.abs(price.total - total) < 0.005 ? price.contingency : 0;
  return <QuotationView key={row.updatedAt} org={org} row={row} client={doc?.partyName || ''} send={send === '1'}
    money={{ total, currency: String(row.currency || 'USD'), deposit: doc?.deposit || 0, depositPct: doc?.depositPct || 0, cost: price.cost, contingency, profit: round2(total - contingency - price.cost) }}
    can={{ edit: canWrite(a.role, 'estimates'), remove: canDelete(a.role), download: canCapability(a.role, 'exports') && !!doc }}>
    {doc ? <><div className="hidden rounded-xl bg-slate-100 p-4 dark:bg-ink-900 sm:block lg:p-6"><DocumentSheets doc={doc} pages={await documentPages(doc)} className="flex"/></div>
      <DocumentList doc={doc} className="sm:hidden"/></> : <DocumentProblemNote {...problem}/>}
  </QuotationView>;
}
