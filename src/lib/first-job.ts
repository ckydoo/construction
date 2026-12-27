/* The "first job" guide on Home. A job that comes from a quotation keeps its
 * price, so the guide leads to the accepted quotation before an empty job form. */
export type GuideStep = { resource: string; label: string; hint: string; href: string; cta: string };
export type OpenQuote = { id: string; status?: string; number?: string; name?: string };

const STEPS: GuideStep[] = [
  { resource: 'clients',   label: 'Add your first client',        hint: 'Name, phone and where the job is — two minutes.',        href: 'm/clients?new=1',   cta: 'Add client' },
  { resource: 'estimates', label: 'Price the job — send a quote', hint: 'List the work and amounts; MYLA totals it for you.',     href: 'm/estimates?new=1', cta: 'Create quote' },
  { resource: 'projects',  label: 'Win it — open the job',        hint: 'Convert the accepted quote, or open the job directly.',  href: 'm/projects?new=1',  cta: 'Open job' },
  { resource: 'arInvoices',label: 'Invoice the client',           hint: 'Turn the job or quote into an invoice.',              href: 'm/arInvoices?new=1', cta: 'Create invoice' },
  { resource: 'payments',  label: 'Record the money in',          hint: 'Open the invoice and record the payment against it.',  href: 'm/arInvoices',  cta: 'Open invoices' },
];

/** Quotations the client can still say yes to. Sent ones count first. */
export function openQuotes(rows: OpenQuote[]): OpenQuote[] {
  const sent = rows.filter(r => r.status === 'SUBMITTED');
  return sent.length ? sent : rows.filter(r => ['DRAFT', 'INTERNAL_REVIEW'].includes(String(r.status || 'DRAFT')));
}

/** `quotes` are the open quotations, needed only while there is no job. A step without a `cta` shows its hint only. */
export function guideSteps(counts: Record<string, number>, quotes: OpenQuote[]): GuideStep[] {
  if (Number(counts.projects || 0) > 0) return STEPS;
  const one = quotes.length === 1 ? quotes[0] : null;
  return STEPS.map(s => {
    if (s.resource === 'projects' && quotes.length) return { ...s, cta: one ? 'Client accepted' : 'Open quotations',
      hint: one ? `When the client says yes to ${one.name || one.number || 'your quotation'}, MYLA sets up the job and the deposit invoice from it.` : 'Open the quotation the client said yes to, then press “Client accepted”.',
      href: one ? `quotes/${encodeURIComponent(one.id)}/edit?next=accept` : 'm/estimates' };
    // An invoice belongs to a job, so without one the form could not be saved.
    if (s.resource === 'arInvoices') return { ...s, cta: '', hint: quotes.length ? 'Press “Client accepted” first. Type the deposit there and MYLA writes the invoice.' : 'Open the job first, then invoice it.' };
    return s;
  });
}
