/* A quotation or invoice on its own: inside the record drawer, or opened to print. */
import { notFound } from 'next/navigation';
import { requirePageModule } from '@/lib/page-modules';
import { isPreviewableResource } from '@/lib/document-preview';
import { loadDocument } from '@/lib/document-model';
import { documentPages } from '@/lib/document-pdf';
import { DocumentList, DocumentProblemNote, DocumentSheets } from '@/components/DocumentPages';

export const dynamic = 'force-dynamic';

export default async function DocumentPreviewPage({ params }: { params: Promise<{ org: string; resource: string; id: string }> }) {
  const { org, resource, id } = await params;
  if (!isPreviewableResource(resource)) notFound();
  const a = await requirePageModule(org, { resourceId: resource });
  const { doc, problem } = await loadDocument(a, resource, id);
  if (!doc) { if (problem.status === 404) notFound(); return <main className="p-4"><DocumentProblemNote {...problem}/></main>; }
  return <main className="document-print min-h-screen bg-slate-100 p-3 dark:bg-ink-950 sm:p-6">
    <style>{'@media print { @page { size: A4; margin: 0; } }'}</style>
    <DocumentSheets doc={doc} pages={await documentPages(doc)} className="hidden sm:flex print:!flex"/>
    <DocumentList doc={doc} className="sm:hidden print:hidden"/>
  </main>;
}
