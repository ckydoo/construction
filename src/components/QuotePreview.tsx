'use client';
/* What the client will see: selling prices only, never the cost or the markup. */
import { date, money, num } from '@/lib/format';
import { quoteTotals, toRecordPayload, type QuoteDraft } from '@/lib/quote-studio';
import { clientQuoteLines } from '@/lib/client-pricing';
import { clientPriceView, documentRows } from '@/lib/quote-pricing';

export default function QuotePreview({ draft, clientLabel = '', orgName = 'Your company', depositPct = 0 }: { draft: QuoteDraft; clientLabel?: string; orgName?: string; depositPct?: number }) {
  const totals = quoteTotals(draft);
  const lines = clientQuoteLines(toRecordPayload(draft), totals.lines, totals.total);
  const rows = documentRows(lines, clientPriceView(draft, lines));
  const m = (v: number) => money(v, draft.currency);
  return <article className="text-[14px]">
    <header className="border-b divider pb-4"><p className="text-[13px] muted">{orgName}</p><h3 className="mt-1 break-words text-xl font-semibold text-ink-900 dark:text-white">{draft.name || 'Untitled quotation'}</h3>
      <p className="mt-1 muted">For {clientLabel || 'the client you choose'}{draft.submittedDate ? ` · ${date(draft.submittedDate)}` : ''}{draft.noExpiry ? ' · no expiry' : draft.validUntil ? ` · valid until ${date(draft.validUntil)}` : ''}</p></header>
    {!rows.length && <p className="py-8 text-center muted">Add some work to see it here.</p>}
    <ul>{rows.map((r, i) => r.kind === 'heading'
      ? <li key={i} className="flex justify-between gap-4 border-b divider pb-2 pt-5 font-semibold text-ink-900 dark:text-white"><span className="min-w-0 break-words">{r.text}</span>{r.amount !== null && <span className="tabular-nums">{m(r.amount)}</span>}</li>
      : <li key={i} className="flex justify-between gap-4 py-2"><span className="min-w-0 break-words">{r.line.description}<span className="block text-[13px] muted">{num(r.line.qty, 2)} {r.line.unit || ''}{r.line.detail ? ` · ${r.line.detail}` : ''}</span></span>{r.priced && <span className="shrink-0 tabular-nums">{m(r.line.total)}</span>}</li>)}</ul>
    <div className="mt-3 space-y-1.5 border-t divider pt-3"><p className="flex justify-between text-[17px] font-semibold text-ink-900 dark:text-white"><span>Quotation total</span><span className="tabular-nums">{m(totals.total)}</span></p>
      {depositPct > 0 && <p className="flex justify-between muted"><span>Deposit, {depositPct}%</span><span className="tabular-nums">{m(Math.round(totals.total * depositPct) / 100)}</span></p>}
      {Number(draft.retentionPct) > 0 && <p className="muted">{draft.retentionPct}% retention is held from each payment until it is due for release.</p>}</div>
    {draft.scope && <section className="mt-5 border-t divider pt-4"><h4 className="font-semibold text-ink-900 dark:text-white">Included and not included</h4><p className="mt-1.5 whitespace-pre-wrap break-words muted">{draft.scope}</p></section>}
  </article>;
}
