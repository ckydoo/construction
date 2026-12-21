/* Giving a teammate a job, in one step.
 *
 * Staff only see jobs that name them: as the job's manager, a crew leader, or
 * on a task or time sheet (app_staff_project_ids in Postgres). This writes
 * those same records, so it grants nothing the access rules did not already
 * allow an owner or administrator to grant by hand. */
import type { AuthCtx } from './auth';
import { MODULES, type WorkspaceConfig } from './catalog';
import { fetchAll } from './fetch';
import { createRecord, deleteRecord, updateRecord } from './records';
import { getResource } from './resources';
import { supabase } from './supabase';

type Done = { ok: true; message: string; employeeId?: string } | { ok: false; error: string; status: number };
const fail = (error: string, status = 400): Done => ({ ok: false, error, status });
const crewName = (person: string, job: string) => `${person} – ${job}`;
const firstError = (errors: Record<string, any>, fallback: string) => String(Object.values(errors)[0] || fallback);

export type JobLink = { projectId: string; employeeId: string; via: 'manager' | 'crews' | 'tasks' | 'timesheets'; recordId: string };
const LINK_FIELDS = { tasks: 'assignedTo', timesheets: 'employeeId', crews: 'crewLeader' } as const;

/** Every link that lets a staff member see a job. Mirrors app_staff_project_ids. */
export function jobLinks(rows: { id: string; resource: string; project_id: string | null; data: any }[]): JobLink[] {
  return rows.flatMap((r): JobLink[] => {
    if (r.resource === 'projects') return r.data?.manager ? [{ projectId: r.id, employeeId: String(r.data.manager), via: 'manager', recordId: r.id }] : [];
    const field = LINK_FIELDS[r.resource as keyof typeof LINK_FIELDS];
    const employee = field && r.data?.[field];
    return employee && r.project_id ? [{ projectId: r.project_id, employeeId: String(employee), via: r.resource as JobLink['via'], recordId: r.id }] : [];
  });
}

export async function loadJobAccess(orgId: string) {
  const rows = await fetchAll('records', q => q.eq('organization_id', orgId).is('deleted_at', null)
    .in('resource', ['projects', 'crews', 'tasks', 'timesheets']), 'id,resource,title,number,status,project_id,data');
  return {
    jobs: rows.filter(r => r.resource === 'projects').map(r => ({ id: String(r.id), label: String(r.title || r.number), closed: r.status === 'CLOSED' })),
    links: jobLinks(rows),
    titles: new Map(rows.map(r => [String(r.id), String(r.title || '')])),
  };
}

/** Staff records need the Staff section. Add only its own lists, so the rest of
 *  a small workspace's menu stays as the owner left it. */
export function withStaffSection(config: WorkspaceConfig): WorkspaceConfig {
  const hr = MODULES.find(m => m.id === 'hr')!;
  return {
    ...config,
    modules: [...new Set([...(config.modules || []), hr.id])],
    resources: [...new Set([...(config.resources || []), ...hr.resources])],
  };
}

async function ensureStaffSection(a: AuthCtx) {
  const config: WorkspaceConfig = { ...a.config, ...(a.org.config || {}) };
  const next = withStaffSection(config);
  if (next.modules.length === config.modules?.length && next.resources.length === config.resources?.length) return true;
  const { error } = await (await supabase()).from('organizations').update({ config: next }).eq('id', a.orgId);
  return !error;
}

/** `save` links a newly created staff record to the person's account or invitation. */
export async function giveJob(a: AuthCtx, person: { name: string; employeeId: string | null; save: (employeeId: string) => Promise<boolean> }, projectId: string): Promise<Done> {
  const access = await loadJobAccess(a.orgId);
  const job = access.jobs.find(j => j.id === projectId);
  if (!job) return fail('Choose a job that exists in this workspace');
  if (!(await ensureStaffSection(a))) return fail('The Staff section could not be switched on. Please try again.', 409);

  let employeeId = person.employeeId;
  if (!employeeId) {
    const made = await createRecord(a.orgId, a.userId, a.name, getResource('employees')!, { name: person.name }, a.config.limits);
    if (!made.ok) return fail(firstError(made.errors, 'The staff record could not be created.'));
    employeeId = String(made.row.id);
    if (!(await person.save(employeeId))) {
      await deleteRecord(a.orgId, a.userId, a.name, getResource('employees')!, employeeId, undefined, true);
      return fail('The teammate could not be linked to a staff record. Please try again.', 409);
    }
  }
  const onJob = access.links.filter(l => l.projectId === projectId);
  if (onJob.some(l => l.employeeId === employeeId)) return { ok: true, employeeId, message: `${person.name} already has ${job.label}.` };
  // One person manages a job. Anyone added after that leads a crew on it, so
  // giving a job to a second teammate never takes it away from the first.
  const saved = onJob.some(l => l.via === 'manager')
    ? await createRecord(a.orgId, a.userId, a.name, getResource('crews')!, { name: crewName(person.name, job.label), crewLeader: employeeId, projectId }, a.config.limits)
    : await updateRecord(a.orgId, a.userId, a.name, getResource('projects')!, projectId, { manager: employeeId });
  if (!saved.ok) return fail(firstError(saved.errors, 'The job could not be given. Please try again.'), 409);
  return { ok: true, employeeId, message: `${person.name} can now see ${job.label}.` };
}

export async function takeJob(a: AuthCtx, person: { name: string; employeeId: string | null }, projectId: string): Promise<Done> {
  const access = await loadJobAccess(a.orgId);
  const job = access.jobs.find(j => j.id === projectId);
  const mine = access.links.filter(l => l.projectId === projectId && l.employeeId === person.employeeId);
  if (!job || !mine.length) return fail('This teammate does not have that job.', 404);
  for (const link of mine) {
    if (link.via === 'manager') {
      const r = await updateRecord(a.orgId, a.userId, a.name, getResource('projects')!, projectId, { manager: null });
      if (!r.ok) return fail(firstError(r.errors, 'The job could not be removed.'), 409);
    } else if (link.via === 'crews') {
      // Delete only a crew that giveJob made. One the owner set up stays, without its leader.
      const r = access.titles.get(link.recordId) === crewName(person.name, job.label)
        ? await deleteRecord(a.orgId, a.userId, a.name, getResource('crews')!, link.recordId)
        : await updateRecord(a.orgId, a.userId, a.name, getResource('crews')!, link.recordId, { crewLeader: null });
      if (!r.ok) return fail('error' in r ? r.error : firstError(r.errors, 'The job could not be removed.'), 409);
    }
  }
  // Tasks and time sheets are work history. Leave them and say so.
  if (mine.some(l => l.via === 'tasks' || l.via === 'timesheets'))
    return { ok: true, message: `${person.name} still has tasks or time sheets on ${job.label}, so they can still see it. Reassign those to remove access.` };
  return { ok: true, message: `${person.name} can no longer see ${job.label}.` };
}
