/* Notices about a job for the people who run it. */
import type { CouncilStage } from './council';
import { adminUserIds, notifyUsersByCategory } from './notification-service';
import { hasServiceKey, supabaseAdmin } from './supabase';

/** The owners, and the job manager if that person has a login. */
export async function jobPeople(orgId: string, manager: unknown): Promise<string[]> {
  const admins = await adminUserIds(orgId);
  if (!manager) return admins;
  const { data } = await supabaseAdmin().from('memberships').select('user_id').eq('organization_id', orgId).eq('staff_employee_id', String(manager));
  return Array.from(new Set([...admins, ...(data || []).map(r => String(r.user_id))]));
}

export async function tellAboutFailedInspection(orgId: string, actorId: string, job: { id: string; name: string; manager?: unknown }, stage: CouncilStage): Promise<void> {
  if (!hasServiceKey()) return;
  try {
    const people = (await jobPeople(orgId, job.manager)).filter(p => p !== actorId);
    await notifyUsersByCategory(orgId, people, 'tasks', 'Council inspection failed', `${stage.name} failed on ${job.name}. ${stage.note || ''}`.trim(), 'ALERT', `/projects/${encodeURIComponent(job.id)}?tab=work`, `council:failed:${job.id}:${stage.id}:${stage.fails || 1}:${stage.on}`);
  } catch (e) { console.error('Failed inspection notice not sent', e instanceof Error ? e.message : 'unknown'); }
}
