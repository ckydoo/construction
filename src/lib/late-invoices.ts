/* Late is worked out from the due date, so it is right before anyone changes a status. */
export type LateInvoice = { id: string; number: string; clientName: string; projectName: string | null; daysLate: number; amount: number; currency: string };
import { round2 } from './round';
const day = (v: unknown) => String(v || '').slice(0, 10);

export function lateInvoiceRows(invoices: any[], names: { client: (id: string) => string; project: (id: string) => string }, base: string, today = new Date().toISOString().slice(0, 10)): LateInvoice[] {
  return invoices
    .filter(i => !['DRAFT', 'VOID', 'PAID'].includes(String(i.status || '').toUpperCase()) && i.dueDate && day(i.dueDate) < today)
    .map(i => ({
      id: i.id, number: i.number || '', clientName: i.clientId ? names.client(i.clientId) : '', projectName: (i.projectId && names.project(i.projectId)) || null,
      daysLate: Math.floor((Date.parse(today) - Date.parse(day(i.dueDate))) / 86_400_000),
      amount: round2(Math.max(0, (Number(i.total) || 0) - (Number(i.amountPaid) || 0))), currency: i.currency || base,
    }))
    .filter(i => i.amount > 0).sort((x, y) => y.daysLate - x.daysLate);
}

/** Invoices written but not sent. Nobody owes them yet, so they are easy to forget. */
export type DraftInvoice = { id: string; number: string; clientName: string; projectName: string | null; amount: number; currency: string };
export function draftInvoiceRows(invoices: any[], names: { client: (id: string) => string; project: (id: string) => string }, base: string): DraftInvoice[] {
  return invoices.filter(i => String(i.status || 'DRAFT').toUpperCase() === 'DRAFT').map(i => ({
    id: i.id, number: i.number || '', clientName: i.clientId ? names.client(i.clientId) : '', projectName: (i.projectId && names.project(i.projectId)) || null,
    amount: round2(Number(i.total) || 0), currency: i.currency || base,
  })).filter(i => i.amount > 0).sort((x, y) => y.amount - x.amount);
}
