/* What a week of someone's time costs the job, worked out from their monthly pay.
 * Pure, so the form and the server give the same figure. */
import { round2 } from './round';

type Row = Record<string, any>;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const blank = (v: unknown) => v === null || v === undefined || v === '';
const up = (v: unknown) => String(v || '').toUpperCase();

/** A 44-hour week over a year, spread across 12 months. */
export const MONTH_HOURS = 44 * 52 / 12;
export const OVERTIME_RATE = 1.5;
export const LABOUR_COST_BASIS = 'monthly pay over a 44-hour week, with overtime at time and a half';

/** Null when the pay or the hours are missing, or when the pay is in another currency than the job. */
export function labourCostFor(sheet: Row, employee: Row | null | undefined, jobCurrency: string): number | null {
  const pay = num(employee?.basicSalary), hours = num(sheet.regularHours) + num(sheet.overtimeHours) * OVERTIME_RATE;
  if (!(pay > 0) || !(hours > 0) || up(employee?.currency || 'USD') !== up(jobCurrency)) return null;
  return round2(pay / MONTH_HOURS * hours);
}

/** The cost to save. A figure typed by hand is kept; one worked out before follows the hours and the person. */
export function nextLabourCost(row: Row, prior: Row | null, cost: number | null, priorCost: number | null): unknown {
  if (blank(row.labourCost)) return cost;
  const untouched = !!prior && !blank(prior.labourCost) && num(prior.labourCost) === num(row.labourCost) && priorCost !== null && num(prior.labourCost) === priorCost;
  return untouched && cost !== null ? cost : row.labourCost;
}

export const isUncosted = (sheet: Row) => ['APPROVED', 'POSTED'].includes(up(sheet.status)) && !(num(sheet.labourCost) > 0) && num(sheet.regularHours) + num(sheet.overtimeHours) > 0;
export const UNCOSTED_WARNING = 'This time sheet has no labour cost, so it adds nothing to the job’s cost. Return it to draft, enter the labour cost, or add the person’s monthly pay to their staff record, then approve it again.';
