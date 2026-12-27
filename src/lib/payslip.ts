/* Wages, person by person. Each line of a payroll period is one person: their
 * gross pay, and the deductions typed for them. Myla does not work out PAYE or NSSA. */
import type { DocLine } from './financial';
import { basisOf, PAY_DEFAULTS, type PaySettings } from './pay-settings';
import { round2 } from './round';
import type { DocumentModel } from './document-model';

type Row = Record<string, any>;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
export const deductionOf = (l: DocLine) => round2(num(l.deduction));
export const netOf = (l: DocLine) => round2(l.total - deductionOf(l));
/** Periods saved before pay was kept per person have lines without a deduction. */
export const isPerPerson = (lines: DocLine[]) => lines.some(l => l.deduction !== undefined);
export const payLine = (description = '', gross = 0, deduction = 0): DocLine => ({ description, detail: '', qty: 1, unitPrice: gross, total: round2(gross), deduction });

export type StaffPay = { pay: PaySettings; start?: string; end?: string; sheets?: Row[] };
const DAY = 86400000;
const periodDays = (start?: string, end?: string) => { const n = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY + 1; return n > 0 ? Math.round(n) : 0; };
const plain = (n: number) => String(round2(n));

/** What one person earns in the period, with the working shown under their name. Null when it is not their turn to be paid. */
export function periodPay(person: Row, { pay, start, end, sheets = [] }: StaffPay): { gross: number; detail: string } | null {
  const amount = num(person.basicSalary), basis = basisOf(person), days = periodDays(start, end);
  // A month's pay does not belong in a weekly or fortnightly period.
  if (basis === 'MONTHLY') return days && days < 28 ? null : { gross: amount, detail: '' };
  if (basis === 'WEEKLY') { const weeks = Math.max(1, Math.round(days / 7)); return { gross: round2(amount * weeks), detail: amount > 0 ? `${weeks} ${weeks === 1 ? 'week' : 'weeks'} at ${amount.toFixed(2)}` : '' }; }
  // A time sheet belongs to the period its week starts in, so no week is paid twice.
  const mine = sheets.filter(s => s.employeeId === person.id && ['APPROVED', 'POSTED'].includes(String(s.status || '').toUpperCase()) && String(s.weekStart || '') >= String(start) && String(s.weekStart) <= String(end));
  const normal = mine.reduce((t, s) => t + num(s.regularHours), 0), over = mine.reduce((t, s) => t + num(s.overtimeHours), 0);
  return { gross: round2(amount * (normal + over * pay.overtimeRate)), detail: amount > 0 ? `${plain(normal)} hours at ${amount.toFixed(2)}${over ? `, ${plain(over)} overtime hours at ${(amount * pay.overtimeRate).toFixed(2)}` : ''}` : '' };
}

/** Everyone working now who is not on the list yet, at their pay for the period. */
export function staffLines(lines: DocLine[], staff: Row[], currency: string, how: StaffPay = { pay: PAY_DEFAULTS }): { lines: DocLine[]; added: number; otherCurrency: number; notDue: number; needsDates: boolean; hourly: number; noHours: number } {
  const have = new Set(lines.map(l => l.description.trim().toLowerCase()));
  const working = staff.filter(s => !['TERMINATED', 'INACTIVE', 'RESIGNED', 'LEFT'].includes(String(s.status || '').toUpperCase()));
  const mine = working.filter(s => String(s.currency || 'USD') === currency);
  const missing = mine.filter(s => { const k = String(s.name || s.title || '').trim().toLowerCase(); if (!k || have.has(k)) return false; have.add(k); return true; });
  const kept = lines.filter(l => l.description.trim() || l.unitPrice), others = { otherCurrency: working.length - mine.length };
  if (!periodDays(how.start, how.end) && missing.some(s => basisOf(s) !== 'MONTHLY')) return { lines: kept, added: 0, ...others, notDue: 0, needsDates: true, hourly: 0, noHours: 0 };
  const paid = missing.map(s => ({ s, p: periodPay(s, how) })), due = paid.filter(x => x.p), hourly = due.filter(x => basisOf(x.s) === 'HOURLY');
  return { lines: [...kept, ...due.map(({ s, p }) => ({ ...payLine(String(s.name || s.title).trim(), p!.gross), detail: p!.detail }))],
    added: due.length, ...others, notDue: paid.length - due.length, needsDates: false, hourly: hourly.length, noHours: hourly.filter(x => num(x.s.basicSalary) > 0 && !x.p!.gross).length };
}

/** The payroll summary says what each person takes home under their name. */
export const withPayDetail = (lines: DocLine[], format: (v: number) => string): DocLine[] =>
  isPerPerson(lines) ? lines.map(l => ({ ...l, detail: `${l.detail ? `${l.detail}. ` : ''}Deductions ${format(deductionOf(l))}, take-home pay ${format(netOf(l))}` })) : lines;

/** One person's payslip, drawn like every other document. */
export function payslipModel(doc: DocumentModel, line: DocLine, index: number, format: (v: number) => string): DocumentModel {
  const net = netOf(line), off = deductionOf(line);
  return { ...doc, pay: 'Pay', kind: 'Payslip', shortTitle: 'Payslip', number: `${doc.number}-${index + 1}`, intro: '',
    facts: [{ label: 'Employee', value: line.description, strong: true }, ...doc.facts.filter(f => f.label === 'Date'), { label: 'Take-home pay', value: format(net), strong: true }],
    more: doc.more.filter(f => ['Period ending', 'Payment date', 'Status'].includes(f.label)),
    rows: [{ kind: 'line', no: 1, priced: true, line: { description: 'Gross pay', detail: line.detail, qty: 1, unitPrice: line.total, total: line.total } }],
    totals: [{ label: 'Gross pay', value: format(line.total), kind: 'line' }, { label: 'Deductions', value: format(-off || 0), kind: 'line' }, { label: 'Take-home pay', value: format(net), kind: 'total' }],
    reporting: '', total: net, balance: net, paid: 0, deposit: 0, depositPct: 0, terms: [],
    signatures: [doc.signatures[0], { title: 'Received by the employee', name: 'Signature and date' }], party: null, partyName: line.description };
}
