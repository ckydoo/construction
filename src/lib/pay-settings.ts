/* How a company pays its people. Kept in organizations.config.pay, so no
 * database change is needed. The choice is the starting point for new staff:
 * a figure already on a staff record never changes its meaning. */
export const PAY_BASES = ['MONTHLY', 'WEEKLY', 'HOURLY'] as const;
export type PayBasis = (typeof PAY_BASES)[number];
export type PaySettings = { basis: PayBasis; weekHours: number; overtimeRate: number };

type Row = Record<string, any>;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const isBasis = (v: unknown): v is PayBasis => (PAY_BASES as readonly unknown[]).includes(v);

export const PAY_DEFAULTS: PaySettings = { basis: 'MONTHLY', weekHours: 44, overtimeRate: 1.5 };
export const PAY_UNIT: Record<PayBasis, string> = { MONTHLY: 'month', WEEKLY: 'week', HOURLY: 'hour' };

export function paySettingsErrors(p: Row): string | null {
  if (!isBasis(p.basis)) return 'Choose monthly, weekly or hourly pay.';
  if (typeof p.weekHours !== 'number' || !(p.weekHours > 0) || p.weekHours > 84) return 'Normal hours in a week must be more than 0 and at most 84.';
  if (typeof p.overtimeRate !== 'number' || !(p.overtimeRate >= 1) || p.overtimeRate > 5) return 'The overtime rate must be between 1 and 5.';
  return null;
}
export function normalisePay(raw: unknown): PaySettings {
  const p = { ...PAY_DEFAULTS, ...(raw && typeof raw === 'object' ? raw as Row : {}) };
  return paySettingsErrors(p) ? PAY_DEFAULTS : { basis: p.basis, weekHours: p.weekHours, overtimeRate: p.overtimeRate };
}

/** Pay entered before this choice existed was always a month's pay. */
export const basisOf = (staff: Row | null | undefined): PayBasis => isBasis(staff?.payBasis) ? staff.payBasis : 'MONTHLY';
/** What to put on a staff record that has no choice yet: monthly if it already has pay, otherwise the company's choice. */
export const startingBasis = (saved: Row | null | undefined, pay: PaySettings): PayBasis =>
  isBasis(saved?.payBasis) ? saved.payBasis : num(saved?.basicSalary) > 0 ? 'MONTHLY' : pay.basis;

/** What one normal hour costs. A month is the weekly hours over a year, spread across 12 months. */
export function hourlyRate(staff: Row | null | undefined, pay: PaySettings): number {
  const amount = num(staff?.basicSalary), basis = basisOf(staff);
  return basis === 'HOURLY' ? amount : amount / (basis === 'WEEKLY' ? pay.weekHours : pay.weekHours * 52 / 12);
}
