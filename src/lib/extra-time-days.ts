/* The days approved variations add to a job, kept apart from the saving so a page can use them. Pure. */
type Row = Record<string, any>;
export const approved = (status: unknown) => ['APPROVED', 'INCLUDED_IN_CERT'].includes(String(status || '').toUpperCase());
export const daysOf = (v: unknown) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? n : 0; };

export function extraTimeAdded(project: Row): Record<string, number> {
  try { const x = JSON.parse(String(project.extraTime || '{}')); return x && typeof x === 'object' && !Array.isArray(x) ? x : {}; } catch { return {}; }
}
export const extraDays = (project: Row) => Object.values(extraTimeAdded(project)).reduce((t, n) => t + daysOf(n), 0);

/** The job's new date, or null when nothing changes. Null too for a variation approved before days were counted:
 *  someone may have moved the date by hand already. */
export function extraTimeChange(project: Row, id: string, before: unknown, after: unknown, timeExtension: unknown): { endDate: string; extraTime: string; days: number } | null {
  const added = extraTimeAdded(project), had = daysOf(added[id]);
  if (approved(before) && !(id in added)) return null;
  const days = (approved(after) ? daysOf(timeExtension) : 0) - had, end = String(project.endDate || '').slice(0, 10);
  if (!days || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return null;
  const { [id]: _had, ...rest } = added, d = new Date(`${end}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days);
  return { endDate: d.toISOString().slice(0, 10), extraTime: JSON.stringify(had + days ? { ...rest, [id]: had + days } : rest), days };
}
