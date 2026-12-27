'use client';
/* The next step on a request, an order or a supplier bill: order it, record what
 * arrived, enter the bill, or record what was paid. The form opens filled in. */
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RESOURCE_MAP } from '@/lib/resources';
import { canWrite } from '@/lib/catalog';
import { resourceFullyEnabled, type ConfigLike } from '@/lib/module-visibility';
import { apiGet, apiSend, orgApi } from '@/lib/client';
import { userMessage } from '@/lib/user-message';
import { Button } from './ui';
import { useToast } from './Providers';
import RecordForm, { type RefOptions } from './RecordForm';

const DELIVERY = { target: 'goodsReceipts', label: 'Record delivery', icon: 'PackageCheck', when: ['APPROVED', 'PARTIALLY_RECEIVED'], done: 'Delivery recorded', note: 'The order and stock are up to date.' };
export const NEXT: Record<string, (typeof DELIVERY)[]> = {
  requisitions: [{ target: 'purchaseOrders', label: 'Order this', icon: 'ShoppingCart', when: ['APPROVED'], done: 'Order created', note: 'The request is marked as ordered once this order is approved.' }],
  purchaseOrders: [DELIVERY, { target: 'apBills', label: 'Enter supplier bill', icon: 'FileInput', when: ['PARTIALLY_RECEIVED', 'RECEIVED'], done: 'Supplier bill saved', note: 'The bill is linked to the order.' }],
  apBills: [{ target: 'payments', label: 'Record payment', icon: 'Banknote', when: ['ISSUED', 'OVERDUE', 'PARTIALLY_PAID'], done: 'Payment recorded', note: 'The supplier bill is up to date.' }],
};
type Step = typeof DELIVERY;

/** The next steps this person may record for a request, an order or a bill. */
export const nextSteps = (resource: string, row: any, role: string | undefined, config: ConfigLike): Step[] =>
  (NEXT[resource] || []).filter(n => role && canWrite(role, n.target) && resourceFullyEnabled(config, n.target) && n.when.includes(String(row?.status)));

type Props = { org: string; resource: string; row: any; role?: string; config: ConfigLike; refs: RefOptions };
export default function LinkedNext(p: Props) {
  const steps = nextSteps(p.resource, p.row, p.role, p.config);
  return steps.length ? <div className="flex flex-wrap gap-2 border-t divider px-4 py-4">{steps.map(next => <LinkedStep key={next.target} {...p} next={next}/>)}</div> : null;
}

export function LinkedStep({ org, resource, row, next, refs, onDone }: Pick<Props, 'org' | 'resource' | 'row' | 'refs'> & { next: Step;
  /** Set when chosen from a list: the form opens at once and this runs when it closes. */ onDone?: () => void }) {
  const qc = useQueryClient(), toast = useToast();
  const [draft, setDraft] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>();
  const started = useRef(false);
  useEffect(() => { if (onDone && !started.current) { started.current = true; void start(); } });
  async function start() {
    setBusy(true); setErrors(undefined);
    try { setDraft((await apiGet(orgApi(org, `linked-draft?from=${resource}&to=${next.target}&id=${encodeURIComponent(row.id)}`))).values); }
    catch (e: any) { toast.push({ tone: 'error', title: 'Could not open the form', description: userMessage(e) }); onDone?.(); }
    finally { setBusy(false); }
  }
  const save = async (values: Record<string, unknown>) => {
    setBusy(true);
    try {
      const r: any = await apiSend(orgApi(org, `records/${next.target}`), 'POST', values);
      setDraft(null); onDone?.(); toast.push({ tone: 'success', title: next.done, description: values.status === 'DRAFT' || values.status === 'PENDING' ? undefined : next.note });
      if (r?.warning) toast.push({ tone: 'warning', title: 'Check what you saved', description: r.warning });
      for (const key of ['record', 'records', 'related']) qc.invalidateQueries({ queryKey: [key, org] });
    } catch (e: any) {
      setErrors(e.details && typeof e.details === 'object' ? { ...e.details } : { _: userMessage(e, 'We couldn’t save that. Please try again.') });
    } finally { setBusy(false); }
  };
  const form = <RecordForm def={RESOURCE_MAP[next.target]} open={!!draft} prefill={draft || undefined} onClose={() => { setDraft(null); onDone?.(); }} onSubmit={save} refs={refs} org={org} submitting={busy} serverErrors={errors}/>;
  if (onDone) return form;
  return <><Button icon={next.icon} loading={busy && !draft} onClick={start}>{next.label}</Button>{form}</>;
}
