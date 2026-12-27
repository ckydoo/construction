/* Emailing a quotation or invoice to a client: rules and wording only, so they can be checked without a server. */
import { money, date } from './format';

export const EMAILABLE: Record<string, { ready: string[]; draft: string[]; sentStatus: string }> = {
  estimates: { ready: ['SUBMITTED', 'AWARDED'], draft: ['DRAFT', 'INTERNAL_REVIEW'], sentStatus: 'SUBMITTED' },
  changeOrders: { ready: ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'INCLUDED_IN_CERT'], draft: ['DRAFT'], sentStatus: 'SUBMITTED' },
  arInvoices: { ready: ['ISSUED', 'OVERDUE', 'PARTIALLY_PAID', 'PAID'], draft: ['DRAFT'], sentStatus: 'ISSUED' },
};
/** Emails one company may send to clients in 24 hours. */
export const DAILY_DOCUMENT_EMAILS = 50;

export function emailState(resource: string, status: unknown): 'ready' | 'draft' | 'no' {
  const rule = EMAILABLE[resource]; const s = String(status || 'DRAFT').toUpperCase();
  return !rule ? 'no' : rule.ready.includes(s) ? 'ready' : rule.draft.includes(s) ? 'draft' : 'no';
}

/** One plain address. Lists, names and line breaks are refused so a document goes to exactly one person. */
export function validEmail(value: unknown): string | null {
  const v = String(value ?? '').trim();
  return v.length <= 254 && /^[^\s@,;<>()"\\]+@[^\s@,;<>()"\\]+\.[^\s@,;<>()"\\.]{2,}$/.test(v) ? v : null;
}

type Doc = { resource: string; documentNo: string; total: number; balance: number; currency: string; row: any; companyName: string; clientName: string; /** Where a client approves a variation. */ approvalLink?: string };
/** What the document is called in a sentence, and the word for having been sent. */
export const DOCUMENT_WORDS: Record<string, { kind: string; sent: string }> = {
  estimates: { kind: 'quotation', sent: 'submitted' }, changeOrders: { kind: 'variation', sent: 'submitted' }, arInvoices: { kind: 'invoice', sent: 'issued' },
};

export function defaultDocumentEmail(d: Doc): { subject: string; message: string } {
  const quote = d.resource === 'estimates';
  const kind = quote ? 'Quotation' : d.resource === 'changeOrders' ? 'Variation' : 'Invoice';
  const job = String(d.row?.name || d.row?.title || '').trim();
  const lines = [`Dear ${d.clientName},`, ''];
  if (quote) {
    lines.push(`Please find attached our quotation ${d.documentNo}${job ? ` for ${job}` : ''}. The total is ${money(d.total, d.currency)}.`);
    if (d.row?.noExpiry !== true && d.row?.validUntil) lines.push('', `It is valid until ${date(d.row.validUntil)}.`);
    lines.push('', 'Please reply to this email if you have any questions or would like to go ahead.');
  } else if (d.resource === 'changeOrders') {
    const days = Number(d.row?.timeExtension) || 0;
    lines.push(`Please find attached variation ${d.documentNo}${job ? `: ${job}` : ''}. ${d.total < 0 ? `It takes ${money(-d.total, d.currency)} off the contract` : `The price is ${money(d.total, d.currency)}`}${days ? `, and it adds ${days} ${days === 1 ? 'day' : 'days'} to the job` : ''}.`);
    if (d.approvalLink) lines.push('', 'You can approve or decline it here:', d.approvalLink);
  } else if (String(d.row?.status) === 'PAID') {
    lines.push(`Please find attached invoice ${d.documentNo}${job ? ` for ${job}` : ''}, which is fully paid. Thank you.`);
  } else {
    lines.push(`Please find attached invoice ${d.documentNo}${job ? ` for ${job}` : ''}. The amount due is ${money(d.balance, d.currency)}${d.row?.dueDate ? `, payable by ${date(d.row.dueDate)}` : ''}.`);
    lines.push('', `Please quote ${d.documentNo} when you pay.`);
  }
  lines.push('', 'Kind regards,', d.companyName);
  return { subject: `${kind} ${d.documentNo} from ${d.companyName}`, message: lines.join('\n') };
}

const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function renderDocumentEmail(input: { companyName: string; message: string; filename: string; canReply: boolean }) {
  const footer = `Sent by ${input.companyName} using MYLA.${input.canReply ? ` Reply to this email to reach ${input.companyName}.` : ''}`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:32px 16px"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px">
      <tr><td style="padding:24px 32px 0;font-size:18px;font-weight:700">${esc(input.companyName)}</td></tr>
      <tr><td style="padding:20px 32px 28px;font-size:14px;line-height:1.7;color:#334155">${esc(input.message).replace(/https?:\/\/[^\s<]+/g, '<a href="$&" style="color:#0f4c81">$&</a>').replace(/\r?\n/g, '<br>')}
        <p style="margin:24px 0 0;padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:13px">Attached: ${esc(input.filename)}</p></td></tr>
      <tr><td style="padding:16px 32px;border-top:1px solid #e2e8f0;font-size:11px;line-height:1.6;color:#64748b">${esc(footer)}</td></tr>
    </table></td></tr></table>
</body></html>`;
  return { html, text: `${input.message}\n\nAttached: ${input.filename}\n\n${footer}` };
}
