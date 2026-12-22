'use client';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiSend, orgApi } from '@/lib/client';
import { userMessage } from '@/lib/user-message';
import { ago } from '@/lib/format';
import { Button, Card, CardHead, EmptyState, TableSkeleton } from './ui';
import { useToast } from './Providers';

type Deleted = { id: string; resource: string; label: string; title: string; number: string; deletedAt: string };

export default function DeletedRecords({ org }: { org: string }) {
  const qc = useQueryClient(), toast = useToast();
  const [busy, setBusy] = useState('');
  const { data, isLoading, error, refetch } = useQuery<{ rows: Deleted[] }>({
    queryKey: ['deleted', org], queryFn: () => apiGet(orgApi(org, 'deleted')), staleTime: 0, refetchOnMount: 'always',
  });
  const restore = async (r: Deleted) => {
    setBusy(r.id);
    try {
      await apiSend(orgApi(org, 'deleted'), 'POST', { resource: r.resource, id: r.id });
      toast.push({ tone: 'success', title: `${r.label} restored`, description: `${r.title} is back in its list.` });
      await qc.invalidateQueries();
    } catch (e) {
      toast.push({ tone: 'error', title: 'Could not restore', description: userMessage(e as any, 'We couldn’t restore that record. Please try again.') });
    } finally { setBusy(''); }
  };
  const rows = data?.rows || [];
  return <Card className="overflow-hidden"><CardHead title="Deleted records" subtitle="Bring back something deleted by mistake · the latest 200 are shown"/>
    {isLoading ? <TableSkeleton rows={3} cols={3}/>
      : error ? <div className="space-y-3 p-5"><p role="alert" className="text-sm">Deleted records could not be loaded.</p><Button size="sm" onClick={() => refetch()}>Try again</Button></div>
      : !rows.length ? <EmptyState compact icon="Trash2" title="Nothing has been deleted"/>
      : <ul className="max-h-[420px] divide-y overflow-y-auto divider" data-testid="deleted-records">{rows.map(r => <li key={r.id} className="flex items-center gap-3 px-4 py-2.5">
          <div className="min-w-0 flex-1"><p className="truncate text-[13px] font-medium text-ink-900 dark:text-white">{r.title}</p>
            <p className="text-[11px] muted">{[r.label, r.number, `deleted ${ago(r.deletedAt)}`].filter(Boolean).join(' · ')}</p></div>
          <Button size="sm" icon="RotateCcw" loading={busy === r.id} disabled={!!busy} onClick={() => restore(r)} aria-label={`Restore ${r.title}`}>Restore</Button>
        </li>)}</ul>}
  </Card>;
}
