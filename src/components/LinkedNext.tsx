'use client';
/* The next step on an order or a supplier bill: record what arrived, or what
 * was paid. The form opens filled in; saving it updates the order, stock or bill. */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RESOURCE_MAP } from '@/lib/resources';
import { canWrite } from '@/lib/catalog';
import { resourceFullyEnabled, type ConfigLike } from '@/lib/module-visibility';
import { apiGet, apiSend, orgApi } from '@/lib/client';
import { userMessage } from '@/lib/user-message';
import { Button } from './ui';
import { useToast } from './Providers';
import RecordForm, { type RefOptions } from './RecordForm';

const NEXT = {
  purchaseOrders: { target: 'goodsReceipts', label: 'Record delivery', icon: 'PackageCheck', when: ['APPROVED', 'PARTIALLY_RECEIVED'], done: 'Delivery recorded', note: 'The order and stock are up to date.' },
  apBills: { target: 'payments', label: 'Record payment', icon: 'Banknote', when: ['ISSUED', 'OVERDUE', 'PARTIALLY_PAID'], done: 'Payment recorded', note: 'The supplier bill is up to date.' },
} as const;

export default function LinkedNext({ org, resource, row, role, config, refs }: { org: string; resource: string; row: any; role?: string; config: ConfigLike; refs: RefOptions }) {
  const qc = useQueryClient(), toast = useToast();
  const [draft, setDraft] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>();
  const next = NEXT[resource as keyof typeof NEXT];
  if (!next || !role || !canWrite(role, next.target) || !resourceFullyEnabled(config, next.target) || !(next.when as readonly string[]).includes(String(row?.status))) return null;
  const start = async () => {
    setBusy(true); setErrors(undefined);
    try { setDraft((await apiGet(orgApi(org, `linked-draft?from=${resource}&id=${encodeURIComponent(row.id)}`))).values); }
    catch (e: any) { toast.push({ tone: 'error', title: 'Could not open the form', description: userMessage(e) }); }
    finally { setBusy(false); }
  };
  const save = async (values: Record<string, unknown>) => {
    setBusy(true);
    try {
      await apiSend(orgApi(org, `records/${next.target}`), 'POST', values);
      setDraft(null); toast.push({ tone: 'success', title: next.done, description: values.status === 'DRAFT' || values.status === 'PENDING' ? undefined : next.note });
      for (const key of ['record', 'records', 'related']) qc.invalidateQueries({ queryKey: [key, org] });
    } catch (e: any) {
      setErrors(e.details && typeof e.details === 'object' ? { ...e.details } : { _: userMessage(e, 'We couldn’t save that. Please try again.') });
    } finally { setBusy(false); }
  };
  return <div className="border-t divider px-4 py-4">
    <Button icon={next.icon} loading={busy && !draft} onClick={start}>{next.label}</Button>
    <RecordForm def={RESOURCE_MAP[next.target]} open={!!draft} prefill={draft || undefined} onClose={() => setDraft(null)} onSubmit={save} refs={refs} org={org} submitting={busy} serverErrors={errors}/>
  </div>;
}
