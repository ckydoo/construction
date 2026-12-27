/* The one status change that moves a new record on: an invoice handed to the
 * client, or an order sent for approval. It is shown as a button, so nobody has
 * to look for it in the edit form. */
import { validateWorkflowTransition } from './workflow';

export type StatusStep = { to: string; label: string; icon: string; done: string; confirm: string };
const approval = (what: string, note: string): StatusStep => ({ to: 'SUBMITTED', label: 'Send for approval', icon: 'Send', done: 'Sent for approval', confirm: `${what} goes to the person who approves it, under My work. ${note}` });
const STEPS: Record<string, { from: string[]; step: StatusStep }> = {
  arInvoices: { from: ['DRAFT'], step: { to: 'ISSUED', label: 'Mark as sent', icon: 'CheckCircle2', done: 'Invoice marked as sent',
    confirm: 'Use this when you gave the client the invoice yourself, by hand or on WhatsApp. It then counts as money the client owes you. Myla does not send anything.' } },
  purchaseOrders: { from: ['DRAFT'], step: { ...approval('The order', 'It is not sent to the supplier.'), to: 'PENDING_APPROVAL' } },
  requisitions: { from: ['DRAFT'], step: approval('The request', 'It can be ordered once it is approved.') },
  timesheets: { from: ['DRAFT', 'REJECTED'], step: approval('The time sheet', 'The hours count on the job once they are approved.') },
  expenses: { from: ['DRAFT'], step: approval('The claim', 'It counts on the job once it is approved.') },
  changeOrders: { from: ['DRAFT'], step: approval('The variation', 'It is added to the contract once it is approved.') },
  paymentApps: { from: ['DRAFT'], step: approval('The certificate', 'It can be invoiced once it is certified.') },
  apBills: { from: ['DRAFT'], step: { to: 'ISSUED', label: 'Mark as ready to pay', icon: 'CheckCircle2', done: 'Bill is ready to pay',
    confirm: 'Use this when you have checked the bill. It then counts as money you owe and as a cost on the job.' } },
};
export function statusStep(resource: string, status: unknown, role: string | undefined): StatusStep | null {
  const s = STEPS[resource], from = String(status || 'DRAFT').toUpperCase();
  return s && role && s.from.includes(from) && validateWorkflowTransition(resource, from, s.step.to, role).ok ? s.step : null;
}
