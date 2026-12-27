'use client';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiSend, orgApi, refusedFields } from '@/lib/client';
import { statusLabel } from '@/lib/labels';
import { userMessage } from '@/lib/user-message';
import { allowedWorkflowActions, type WorkflowAction } from '@/lib/workflow';
import { Button } from './ui';
import { useToast } from './Providers';

/** The answers an approver can give on an open record: approve it, or turn it down.
 * Queries, snags and other things that need work first are answered on the record itself. */
export function approvalActions(resource: string, status: unknown, role: string | undefined): WorkflowAction[] {
  const actions = role ? allowedWorkflowActions(resource, String(status || ''), role) : [];
  return ['approve', 'certify'].includes(actions[0]?.id) ? actions.filter((a, i) => i === 0 || a.tone === 'red') : [];
}

/** Same choices, and the same checks on the server, as under My work. */
export default function ApprovalButtons({ org, resource, id, actions }: { org: string; resource: string; id: string; actions: WorkflowAction[] }) {
  const qc = useQueryClient(), toast = useToast();
  const [busy, setBusy] = useState('');
  async function run(action: WorkflowAction) {
    setBusy(action.id);
    try {
      const r: any = await apiSend(orgApi(org, 'work-items/action'), 'POST', { resource, id, action: action.id });
      toast.push({ tone: 'success', title: `${action.label} · done`, description: `It is now ${statusLabel(action.to).toLowerCase()}.` });
      if (r?.warning) toast.push({ tone: 'warning', title: 'Check this', description: r.warning });
      await qc.invalidateQueries();
    } catch (e: any) {
      toast.push({ tone: 'error', title: 'Could not complete that action', description: refusedFields(e) || userMessage(e, 'Refresh the page and try again.') });
    } finally { setBusy(''); }
  }
  return <>{actions.map((a, i) => <Button key={a.id} size="sm" variant={i ? 'outline' : 'primary'} icon={i ? undefined : 'CheckCircle2'}
    loading={busy === a.id} disabled={!!busy} onClick={() => void run(a)}>{a.label}</Button>)}</>;
}
