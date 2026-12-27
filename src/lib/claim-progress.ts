/* Claiming work says how much of it is done, so the job's "Work done" follows.
 * It only ever goes up: a higher figure someone typed is theirs to keep. */
import type { AuthCtx } from './auth';
import { canRead } from './catalog';
import { claimedProgress } from './job-finance';
import { loadJobFinance } from './job-finance-data';
import { resourceFullyEnabled } from './module-visibility';
import { logActivity } from './records';
import { hasServiceKey, supabaseAdmin } from './supabase';

type Row = Record<string, any>;
const CLAIMS = ['arInvoices', 'paymentApps'];

export async function recordClaimProgress(a: AuthCtx, resource: string, row: Row | undefined): Promise<void> {
  if (!row?.projectId || !CLAIMS.includes(resource) || ['DRAFT', 'VOID', 'REJECTED'].includes(String(row.status)) || !hasServiceKey()) return;
  // Without the variations or the contract, the percentage would be of the wrong amount.
  if (['changeOrders', 'contracts'].some(r => resourceFullyEnabled(a.config, r) && !canRead(a.role, r))) return;
  try {
    const id = String(row.projectId), job = await loadJobFinance(a, id);
    if (!job || job.project.status === 'CLOSED') return;
    const done = claimedProgress(job.finance, job.grouped.arInvoices || [], job.grouped.paymentApps || []);
    if (done <= (Number(job.project.progress) || 0)) return;
    // Finance staff may claim work but not edit jobs, so this one figure is saved for them.
    const admin = supabaseAdmin();
    const { data: now } = await admin.from('records').select('data,updated_at').eq('id', id).eq('organization_id', a.orgId).eq('resource', 'projects').is('deleted_at', null).maybeSingle();
    if (!now || done <= (Number(now.data?.progress) || 0)) return;
    const { data: saved, error } = await admin.from('records').update({ data: { ...now.data, progress: done } }).eq('id', id).eq('organization_id', a.orgId).eq('updated_at', now.updated_at).select('id');
    if (error) throw new Error(error.message);
    if (saved?.length) await logActivity(a.orgId, a.userId, a.name, 'UPDATE', 'projects', `Work done on ${job.project.number || 'the job'} is now ${done}%, from the work claimed`);
  } catch (e) { console.error('Work done not updated', e instanceof Error ? e.message : 'unknown'); /* the claim is saved */ }
}
