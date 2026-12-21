const cents = (v: unknown) => Math.round((Number(v) || 0) * 100);

/** Starting point for the next invoice on a job. It offers whatever part of the
 *  contract is not invoiced yet (drafts count, voids do not) for the user to
 *  lower for a deposit or stage payment. */
export function jobInvoiceDraft(job: any, invoices: any[], today: string, due: string): Record<string, unknown> {
  const currency = String(job.currency || 'USD');
  const live = invoices.filter(i => String(i.status || '').toUpperCase() !== 'VOID');
  // Different currencies cannot be netted off here, so leave the amount blank.
  const comparable = live.every(i => String(i.currency || 'USD') === currency);
  const invoiced = live.reduce((t, i) => t + cents(i.amount ?? i.total), 0);
  const left = comparable ? Math.max(0, cents(job.contractValue) - invoiced) / 100 : 0;
  const name = String(job.name || job.title || 'this job');
  return {
    name: `Invoice – ${name}`, clientId: job.clientId || '', projectId: job.id,
    invoiceDate: today, dueDate: due, currency, status: 'DRAFT', amount: left, total: left,
    items: [{ description: live.length ? `Balance of works: ${name}` : `Works: ${name}`, detail: '', qty: 1, unitPrice: left, total: left }],
  };
}
