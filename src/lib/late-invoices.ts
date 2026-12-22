/* Late is worked out from the due date, so it is right before anyone changes a status. */
export type LateInvoice = { id: string; number: string; clientName: string; projectName: string | null; daysLate: number; amount: number; currency: string };
const day = (v: unknown) => String(v || '').slice(0, 10);

export function lateInvoiceRows(invoices: any[], names: { client: (id: string) => string; project: (id: string) => string }, base: string, today = new Date().toISOString().slice(0, 10)): LateInvoice[] {
  return invoices
    .filter(i => !['DRAFT', 'VOID', 'PAID'].includes(String(i.status || '').toUpperCase()) && i.dueDate && day(i.dueDate) < today)
    .map(i => ({
      id: i.id, number: i.number || '', clientName: i.clientId ? names.client(i.clientId) : '', projectName: (i.projectId && names.project(i.projectId)) || null,
      daysLate: Math.floor((Date.parse(today) - Date.parse(day(i.dueDate))) / 86_400_000),
      amount: Math.round(Math.max(0, (Number(i.total) || 0) - (Number(i.amountPaid) || 0)) * 100) / 100, currency: i.currency || base,
    }))
    .filter(i => i.amount > 0).sort((x, y) => y.daysLate - x.daysLate);
}
