'use client';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiSend, orgApi } from '@/lib/client';
import { userMessage } from '@/lib/user-message';
import type { StatusStep } from '@/lib/status-step';
import { Button, ConfirmDialog } from './ui';
import { useToast } from './Providers';

/** Moves a new record on, such as "Mark as sent", after saying what that means. */
export default function StatusStepButton({ org, resource, id, step, main }: { org: string; resource: string; id: string; step: StatusStep; main: boolean }) {
  const qc = useQueryClient(), toast = useToast();
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try {
      const r: any = await apiSend(orgApi(org, `records/${resource}/${id}`), 'PATCH', { status: step.to });
      toast.push({ tone: 'success', title: step.done });
      if (r?.warning) toast.push({ tone: 'warning', title: 'Check this', description: r.warning });
      await qc.invalidateQueries();
    } catch (e: any) {
      const details = e?.details && typeof e.details === 'object' ? Object.values(e.details).filter(v => typeof v === 'string').join(' ') : '';
      toast.push({ tone: 'error', title: 'This is not ready yet', description: details || userMessage(e, 'Please try again.') });
    } finally { setBusy(false); setAsking(false); }
  }
  return <><Button size="sm" variant={main ? 'primary' : 'outline'} icon={step.icon} onClick={() => setAsking(true)}>{step.label}</Button>
    <ConfirmDialog safe open={asking} onClose={() => { if (!busy) setAsking(false); }} loading={busy} onConfirm={() => void run()} title={`${step.label}?`} description={step.confirm} confirmLabel={step.label}/></>;
}
