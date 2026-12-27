/* Server-side guardrails for record writes. These checks are not a ledger or a
 * reconciliation engine: where those systems don't exist, fail closed. */
export function recordInvariantErrors(resource: string, row: Record<string, any>, previousStatus?: string | null): Record<string, string> {
  const errors: Record<string, string> = {};
  const status = String(row.status || 'DRAFT').toUpperCase();
  const oldStatus = String(previousStatus || '').toUpperCase();
  if ((resource === 'projects' || resource === 'tasks') && row.progress != null && row.progress !== '') {
    const progress = Number(row.progress);
    if (!Number.isFinite(progress) || progress < 0 || progress > 100) errors.progress = 'Progress must be between 0 and 100.';
  }
  if (resource === 'tasks') {
    const valid = (value: any) => {
      const v = String(value || '');
      if (!v) return true; // pairs may be partial; only order is enforced
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
      const d = new Date(`${v}T00:00:00Z`);
      return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === v;
    };
    if (!valid(row.plannedStart) || !valid(row.plannedEnd) || !valid(row.actualStart) || !valid(row.actualEnd)) {
      errors.plannedStart = 'Enter valid dates (YYYY-MM-DD).';
    } else {
      const d = (v: any) => new Date(`${String(v)}T00:00:00Z`).valueOf();
      if (row.plannedStart && row.plannedEnd && d(row.plannedEnd) < d(row.plannedStart)) {
        errors.plannedEnd = 'Planned finish cannot be before planned start.';
      }
      if (row.actualStart && row.actualEnd && d(row.actualEnd) < d(row.actualStart)) {
        errors.actualEnd = 'Actual finish cannot be before actual start.';
      }
      // Both planned dates set: duration must agree with them (derived elsewhere).
      if (row.plannedStart && row.plannedEnd && row.duration != null && row.duration !== '') {
        const days = Math.round((d(row.plannedEnd) - d(row.plannedStart)) / 86400000) + 1;
        if (days >= 1 && Number(row.duration) !== days) errors.duration = `Duration must equal the planned dates (${days} days inclusive).`;
        else if (days < 1) { const n = Number(row.duration); if (!Number.isInteger(n) || n < 1) errors.duration = 'Duration must be a whole number of days, at least 1.'; }
      } else if (row.duration != null && row.duration !== '') {
        const n = Number(row.duration);
        if (!Number.isInteger(n) || n < 1) errors.duration = 'Duration must be a whole number of days, at least 1.';
      }
    }
  }
  if (resource === 'timesheets') {
    for (const key of ['regularHours','overtimeHours']) {
      if (row[key] != null && row[key] !== '' && (!Number.isFinite(Number(row[key])) || Number(row[key]) < 0)) errors[key] = 'Enter non-negative hours.';
    }
    if (status === 'APPROVED' && oldStatus !== 'APPROVED') {
      if (!row.employeeId) errors.employeeId = 'Select an employee before approval.';
      if (!row.projectId) errors.projectId = 'Select a project before approval.';
      if ((row.regularHours == null || row.regularHours === '') && (row.overtimeHours == null || row.overtimeHours === '')) errors.regularHours = 'Enter hours before approval.';
      const valid = (value: any) => { const v=String(value||''); if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const d=new Date(v+'T00:00:00Z');return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0,10)===v; };
      if (!valid(row.weekStart)) errors.weekStart = 'Enter a valid start date before approval.';
      if (!valid(row.weekEnd)) errors.weekEnd = 'Enter a valid end date before approval.';
      if (!errors.weekStart && !errors.weekEnd && row.weekEnd < row.weekStart) errors.weekEnd = 'End date cannot be before start date.';
    }
  }
  if (resource === 'clients') {
    const cl = row.creditLimit;
    if (cl != null && cl !== '' && (!Number.isFinite(Number(cl)) || Number(cl) < 0)) errors.creditLimit = 'Credit limit cannot be negative.';
    const pt = row.paymentTerms;
    if (pt != null && pt !== '' && (!Number.isFinite(Number(pt)) || !Number.isInteger(Number(pt)) || Number(pt) < 0)) errors.paymentTerms = 'Payment terms must be a whole number of days (0 or more).';
  }
  if (resource === 'payRuns' && Array.isArray(row.items)) {
    const over = row.items.find((l: any) => Number(l?.deduction) > Number(l?.total ?? l?.unitPrice ?? 0));
    if (over) errors.items = `The deductions for ${over.description || 'one person'} are more than the gross pay.`;
  }
  if (resource === 'vendors') {
    const pt = row.paymentTerms;
    if (pt != null && pt !== '' && (!Number.isFinite(Number(pt)) || !Number.isInteger(Number(pt)) || Number(pt) < 0)) errors.paymentTerms = 'Payment terms must be a whole number of days (0 or more).';
    const rt = row.rating;
    if (rt != null && rt !== '' && (!Number.isFinite(Number(rt)) || Number(rt) < 1 || Number(rt) > 5)) errors.rating = 'Supplier rating must be between 1 and 5.';
  }
  if (resource === 'subcontractors') {
    const cl = row.creditLimit;
    if (cl != null && cl !== '' && (!Number.isFinite(Number(cl)) || Number(cl) < 0)) errors.creditLimit = 'Jobs in hand limit cannot be negative.';
    const rt = row.rating;
    if (rt != null && rt !== '' && (!Number.isFinite(Number(rt)) || Number(rt) < 1 || Number(rt) > 5)) errors.rating = 'Supplier rating must be between 1 and 5.';
  }
  if (resource === 'journals' && status === 'POSTED') {
    errors.status = 'Journal posting is unavailable until balanced ledger entries and accounting periods are supported. Save as draft.';
  }
  if (resource === 'journals' && status === 'REVERSED' && oldStatus !== 'REVERSED') {
    errors.status = 'Journal reversal is not a supported action yet. Save as draft.';
  }
  if (resource === 'arInvoices') {
    if (['ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE'].includes(status)) {
      if (!String(row.clientId || '').trim()) errors.clientId = 'Select a client before issuing this invoice.';
      const validDate = (value: any) => {
        const s = String(value || '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
        const d = new Date(`${s}T00:00:00Z`);
        return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === s;
      };
      if (!validDate(row.invoiceDate)) errors.invoiceDate = 'Enter a valid invoice date before issuing.';
      if (!validDate(row.dueDate)) errors.dueDate = 'Enter a valid due date before issuing.';
      if (!errors.invoiceDate && !errors.dueDate && row.dueDate < row.invoiceDate) errors.dueDate = 'Due date cannot be before the invoice date.';
    }
    if (['PAID', 'PARTIALLY_PAID'].includes(status) && status !== oldStatus) {
      errors.status = 'Use “Record and allocate receipt” on this invoice to settle it. Paid-to-date updates automatically when receipts are allocated — it cannot be set by hand.';
    }
  }
  if (resource === 'estimates') {
    const valid=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
    for(const key of ['submittedDate','validUntil'])if(row[key]&&!valid(row[key]))errors[key]='Enter a valid date.';
    if (['SUBMITTED','AWARDED'].includes(status)) {
      if (!valid(row.submittedDate)) errors.submittedDate = 'Enter a quotation date before submission.';
      if (row.noExpiry !== true && !valid(row.validUntil)) errors.validUntil = 'Set a validity date or explicitly choose no expiry.';
      if (row.noExpiry === true && row.validUntil) errors.validUntil = 'Choose either a validity date or no expiry, not both.';
      if (row.submissionReviewed !== true) errors.submissionReviewed = 'Confirm that you reviewed the scope and quotation amount.';
      if (!String(row.scope || '').trim()) errors.scope = 'Describe the reviewed work included and excluded before submission.';
      if (row.total == null || row.total === '' || !Number.isFinite(Number(row.total)) || Number(row.total) < 0) errors.total = 'Enter a valid reviewed quotation amount.';
    }
    if(!errors.submittedDate&&!errors.validUntil&&row.submittedDate&&row.validUntil&&row.validUntil<row.submittedDate)errors.validUntil='Validity cannot end before the quotation date.';
  }
  if (resource === 'apBills') {
    if(!String(row.vendorId||'').trim()&&!String(row.supplierName||'').trim())errors.supplierName='Select a supplier or enter a supplier name. Existing bills must be completed before saving changes.';
    const total=Number(row.total||0),paid=Number(row.amountPaid||0);
    if(!Number.isFinite(total)||total<0)errors.total='Bill total must be zero or greater; credit notes are not supported here.';
    if(!Number.isFinite(paid)||paid<0||paid>total)errors.amountPaid='Paid amount must be between zero and the bill total.';
    if(status==='PAID'&&paid!==total)errors.amountPaid='A paid bill must have its full total recorded as paid.';
    if(status==='PARTIALLY_PAID'&&!(paid>0&&paid<total))errors.amountPaid='A partially paid bill needs a positive payment below its total.';
    if(['DRAFT','ISSUED','OVERDUE'].includes(status)&&paid>0)errors.status='Use Partially paid or Paid when a payment has been recorded.';
  }
  if (resource === 'payments') {
    if (row.apBillId && row.direction !== 'PAYMENT') errors.apBillId = 'Only a payment out can be matched to a supplier bill. Set the direction to payment, or clear the bill.';
    if (row.apBillId && !(Number(row.amount) > 0)) errors.amount = 'Enter the amount paid to the supplier.';
    if (status === 'REVERSED' && oldStatus !== 'REVERSED' && !(row.direction === 'PAYMENT' && ['CLEARED', 'RECONCILED'].includes(oldStatus))) {
      errors.status = 'A receipt can only be reversed with the “Reverse receipt” action on its detail view.';
    }
    if (status === 'RECONCILED' && oldStatus !== 'RECONCILED' && oldStatus !== 'CLEARED') {
      errors.status = 'Only a cleared receipt can be marked reconciled.';
    }
  }
  return errors;
}

const PERIODS: Record<string, [start: string, end: string, message: string]> = {
  projects: ['startDate', 'endDate', 'Planned completion cannot be before the start date.'],
  leaveRequests: ['startDate', 'endDate', 'The last day of leave cannot be before the first day.'],
  timesheets: ['weekStart', 'weekEnd', 'The week cannot end before it starts.'],
  payRuns: ['periodStart', 'periodEnd', 'The pay period cannot end before it starts.'],
  rentalContracts: ['startDate', 'endDate', 'The lease cannot end before it starts.'],
};
/** Entries that cannot be true. Older records may already hold one, so with `prior`
 * a value is only refused when this save changes it. */
export function impossibleEntries(resource: string, row: Record<string, any>, prior?: Record<string, any>): Record<string, string> {
  const errors: Record<string, string> = {};
  const changed = (...keys: string[]) => !prior || keys.some(k => String(row[k] ?? '') !== String(prior[k] ?? ''));
  const day = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? Date.parse(`${v}T00:00:00Z`) : NaN;
  const period = PERIODS[resource];
  if (period && changed(period[0], period[1]) && day(row[period[1]]) < day(row[period[0]])) errors[period[1]] = period[2];
  if (resource === 'timesheets' && changed('regularHours', 'overtimeHours', 'weekStart', 'weekEnd')) {
    const days = (day(row.weekEnd) - day(row.weekStart)) / 86_400_000 + 1, limit = 24 * (days >= 1 ? days : 7);
    if ((Number(row.regularHours) || 0) + (Number(row.overtimeHours) || 0) > limit) {
      errors[Number(row.regularHours) > 0 ? 'regularHours' : 'overtimeHours'] = `There are only ${limit} hours in ${days === 1 ? 'one day' : `${days >= 1 ? days : 7} days`}. Check the hours.`;
    }
  }
  if (resource === 'expenses' && Number(row.amount) < 0 && changed('amount')) errors.amount = 'The amount cannot be less than zero.';
  return errors;
}
