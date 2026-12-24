/* Retention is easy to forget: half is due when the work is complete and the
 * rest months after everyone has left the site. One notice for each part. */
import { retentionState } from './job-finance';

type Row = Record<string, any>;
export type RetentionNotice = { orgId: string; projectId: string; title: string; body: string; href: string; eventKey: string };
const done = (p: Row) => ['COMPLETED', 'CLOSED'].includes(String(p.status)) || Number(p.progress) >= 100;

export function finishedJobs(projects: Row[]): Row[] { return projects.filter(done); }
export function retentionNotice(orgId: string, project: Row, rows: { contracts: Row[]; arInvoices: Row[]; paymentApps: Row[] }, today: string, format: (amount: number, currency: string) => string): RetentionNotice | null {
  const r = retentionState(project, rows.contracts, rows.arInvoices, rows.paymentApps, today);
  if (!(r.due > 0)) return null;
  const last = !!r.finalDate && r.finalDate <= today, currency = String(project.currency || 'USD');
  return { orgId, projectId: String(project.id), title: 'Retention is due', body: `${format(r.due, currency)} is due on ${project.name || project.number}. ${last ? `The ${r.months} month defects period has ended.` : 'The work is complete.'}`,
    href: `/projects/${encodeURIComponent(String(project.id))}?tab=finances`, eventKey: `retention:${project.id}:${last ? 'final' : 'first'}` };
}
