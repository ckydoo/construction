import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { seesProfit } from '@/lib/catalog';
import { requirePageModule } from '@/lib/page-modules';

export default async function ProfitabilityLayout({ children, params }: { children: ReactNode; params: Promise<{ org: string }> }) {
  const { org } = await params;
  const a = await requirePageModule(org, { moduleId: 'reports', resourceId: 'projects' });
  if (!seesProfit(a.role)) notFound();
  return <>{children}</>;
}
