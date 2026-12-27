/* Extra days on an approved variation move the job's planned completion. The
 * job keeps a note of the days each variation added, so nothing is added twice
 * and a variation that is returned to draft gives its days back. */
import { approved, daysOf, extraTimeChange } from './extra-time-days';
import { hasServiceKey, supabaseAdmin } from './supabase';

/** Saves it. The people who approve variations cannot all edit jobs, so only these two figures are written for them. */
export async function syncExtraTime(orgId: string, variation: { id: string; projectId?: string | null; timeExtension?: unknown }, before: unknown, after: unknown): Promise<{ log?: string; warning?: string }> {
  if (!variation.projectId || approved(before) === approved(after)) return {};
  const days = daysOf(variation.timeExtension), missed = approved(after) && days ? { warning: `The ${days} extra ${days === 1 ? 'day was' : 'days were'} not added to the job’s completion date. Change the date on the job.` } : {};
  if (!hasServiceKey()) return missed;
  try {
    const admin = supabaseAdmin();
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data: job } = await admin.from('records').select('number,status,data,updated_at').eq('id', variation.projectId).eq('organization_id', orgId).eq('resource', 'projects').is('deleted_at', null).maybeSingle();
      if (!job || job.status === 'CLOSED') return missed;
      const change = extraTimeChange(job.data || {}, variation.id, before, after, variation.timeExtension);
      if (!change) return approved(after) && days && !job.data?.endDate ? { warning: `This job has no planned completion date, so the ${days} extra ${days === 1 ? 'day' : 'days'} could not be added to it.` } : {};
      const { data: saved, error } = await admin.from('records').update({ data: { ...job.data, endDate: change.endDate, extraTime: change.extraTime } }).eq('id', variation.projectId).eq('organization_id', orgId).eq('updated_at', job.updated_at).select('id');
      if (error) throw new Error(error.message);
      if (saved?.length) return { log: `Planned completion of ${job.number || 'the job'} moved ${Math.abs(change.days)} ${Math.abs(change.days) === 1 ? 'day' : 'days'} ${change.days > 0 ? 'later' : 'earlier'}, to ${change.endDate}` };
    }
  } catch (e) { console.error('Completion date not moved', e instanceof Error ? e.message : 'unknown'); }
  return missed;
}
