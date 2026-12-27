/* A job's contract value is the agreed sum plus every approved variation. The
 * record keeps the agreed sum; every screen adds the variations the same way. */
import { approvedVariation } from './job-finance';
import { round2 } from './round';

type Row = Record<string, any>;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/** Approved variations by job, in the job's own currency. */
export function approvedByJob(changeOrders: Row[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const v of changeOrders.filter(approvedVariation)) { const id = String(v.projectId || ''); out.set(id, round2((out.get(id) || 0) + num(v.amount))); }
  return out;
}
/** Null when this person may not see the agreed sum, so a variation cannot give it away. */
export function contractWithVariations(project: Row, approved: Map<string, number>): number | null {
  const agreed = project.contractValue;
  return agreed === undefined ? null : round2(num(agreed) + (approved.get(String(project.id)) || 0));
}
