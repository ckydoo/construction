/* The database protects approved and paid records with its own short messages,
 * written for developers. These are the same reasons in the user's words. */
const REASONS: [RegExp, string][] = [
  [/^Invoice (with|has) allocation history/, 'This invoice has a payment recorded on it, so it cannot be changed or deleted. If the payment is wrong, reverse that receipt first.'],
  [/^Receipt has allocation history/, 'This receipt is matched to an invoice, so it cannot be changed or deleted. Reverse the receipt instead.'],
  [/^Invoice has unreconciled historical paid/, 'This invoice was marked paid without a receipt. Record the receipt before changing it.'],
  [/^(Submit the record before approval|Record must be approved first)/, 'This must be submitted and approved in order. Save it as submitted first, then an approver can approve it.'],
  [/^Return the approved record to draft/, 'This has been approved, so it cannot be changed. Return it to draft first.'],
];
export function refusalReason(message: unknown): string {
  const text = String(message ?? '');
  return REASONS.find(([match]) => match.test(text))?.[1] || text;
}
