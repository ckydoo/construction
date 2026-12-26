import { notFound } from 'next/navigation';
import QuoteStudio from '@/components/QuoteStudio';
import { canWrite } from '@/lib/catalog';
import { buildScope } from '@/lib/access';
import { getRecord } from '@/lib/records';
import { requirePageModule } from '@/lib/page-modules';

export default async function EditQuotePage({ params, searchParams }: { params: Promise<{ org: string; id: string }>; searchParams: Promise<{ step?: string; next?: string }> }) {
  const { org, id } = await params;
  const { step, next } = await searchParams;
  const a = await requirePageModule(org, { resourceId: 'estimates' });
  if (!canWrite(a.role, 'estimates')) notFound();
  const scope = await buildScope(a);
  const row = await getRecord(a.orgId, 'estimates', id, scope);
  if (!row) notFound();
  return <QuoteStudio org={org} mode="edit" recordId={id} initialRow={row} next={step === 'review' ? 'check' : next === 'send' || next === 'accept' ? next : undefined} />;
}
