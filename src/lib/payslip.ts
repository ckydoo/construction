/* Wages, person by person. Each line of a payroll period is one person: their
 * gross pay, and the deductions typed for them. Myla does not work out PAYE or NSSA. */
import type { DocLine } from './financial';
import { round2 } from './round';
import type { DocumentModel } from './document-model';

type Row = Record<string, any>;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
export const deductionOf = (l: DocLine) => round2(num(l.deduction));
export const netOf = (l: DocLine) => round2(l.total - deductionOf(l));
/** Periods saved before pay was kept per person have lines without a deduction. */
export const isPerPerson = (lines: DocLine[]) => lines.some(l => l.deduction !== undefined);
export const payLine = (description = '', gross = 0, deduction = 0): DocLine => ({ description, detail: '', qty: 1, unitPrice: gross, total: round2(gross), deduction });

/** Everyone working now who is not on the list yet, at their monthly pay. */
export function staffLines(lines: DocLine[], staff: Row[], currency: string): { lines: DocLine[]; otherCurrency: number } {
  const have = new Set(lines.map(l => l.description.trim().toLowerCase()));
  const working = staff.filter(s => !['TERMINATED', 'INACTIVE', 'RESIGNED', 'LEFT'].includes(String(s.status || '').toUpperCase()));
  const mine = working.filter(s => String(s.currency || 'USD') === currency);
  const added = mine.filter(s => { const k = String(s.name || s.title || '').trim().toLowerCase(); if (!k || have.has(k)) return false; have.add(k); return true; });
  return { lines: [...lines.filter(l => l.description.trim() || l.unitPrice), ...added.map(s => payLine(String(s.name || s.title).trim(), num(s.basicSalary)))], otherCurrency: working.length - mine.length };
}

/** The payroll summary says what each person takes home under their name. */
export const withPayDetail = (lines: DocLine[], format: (v: number) => string): DocLine[] =>
  isPerPerson(lines) ? lines.map(l => ({ ...l, detail: `Deductions ${format(deductionOf(l))}, take-home pay ${format(netOf(l))}` })) : lines;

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
