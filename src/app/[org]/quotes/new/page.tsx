import { notFound } from 'next/navigation';
import QuoteStudio from '@/components/QuoteStudio';
import { canWrite } from '@/lib/catalog';
import { requirePageModule } from '@/lib/page-modules';

export default async function NewQuotePage({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const a = await requirePageModule(org, { resourceId: 'estimates' });
  if (!canWrite(a.role, 'estimates')) notFound();
  return <QuoteStudio org={org} mode="create" />;
}
