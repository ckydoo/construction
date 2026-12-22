/* Plain words for stored codes. Records keep codes such as PARTIALLY_PAID;
 * people read "Partially paid". Display only: never save or compare a label. */
const WORDS: Record<string, string> = {
  BID: 'Pricing', BID_PREP: 'Preparing the tender', INCLUDED_IN_CERT: 'Included in certificate',
  APPROVE_AS_NOTED: 'Approved with notes', PRE_COMMISSIONING: 'Pre-commissioning', ON_HOLD: 'On hold',
};
/** Industry short forms that are read as letters, not as words. */
const SHORT_FORMS = new Set(['HSE', 'HVAC', 'LOTO', 'NDT', 'NGO', 'RTGS', 'EFT', 'PPE', 'QA', 'QC', 'USD', 'ZWG', 'ZAR', 'EUR', 'GBP']);

export function statusLabel(value: unknown): string {
  const code = String(value ?? '');
  if (WORDS[code]) return WORDS[code];
  // Only whole codes are rewritten. Text a person typed is left as it is.
  if (!/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/.test(code) || code.length < 2 || SHORT_FORMS.has(code)) return code;
  const text = code.replace(/_/g, ' ').toLowerCase();
  return text[0].toUpperCase() + text.slice(1);
}

// Rejections are logged under APPROVE too, so the word must fit both.
const ACTIONS: Record<string, string> = {
  CREATE: 'Added', UPDATE: 'Changed', DELETE: 'Deleted', POST: 'Posted', APPROVE: 'Decision', ROLE_CHANGE: 'Access changed',
};
export const actionLabel = (value: unknown) => ACTIONS[String(value ?? '')] || statusLabel(value);
