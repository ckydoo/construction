'use client';
/* What a client sees when a builder asks them to approve extra work. */
import { Suspense, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { Button, Card, Icon, Skeleton } from '@/components/ui';
import { apiGet, apiSend } from '@/lib/client';
import { date, money } from '@/lib/format';
import { userMessage } from '@/lib/user-message';

type Variation = { company: string; phone: string; email: string; job: string; number: string; name: string; reason: string; why: string; days: number; amount: number; currency: string; lines: { description: string; detail: string; qty: number; unit: string; total: number }[]; status: string; answer: string; answeredBy: string; answeredAt: string };
export default function Page() { return <Suspense fallback={null}><Approval/></Suspense>; }

function Approval() {
  const { id } = useParams<{ id: string }>(), k = useSearchParams().get('k') || '';
  const [v, setV] = useState<Variation | null>(null), [problem, setProblem] = useState(''), [gone, setGone] = useState('');
  const [name, setName] = useState(''), [note, setNote] = useState(''), [declining, setDeclining] = useState(false), [busy, setBusy] = useState('');
  const load = () => apiGet(`/api/variation-approval/${encodeURIComponent(id)}?k=${encodeURIComponent(k)}`).then(r => setV(r as Variation)).catch(e => setGone(userMessage(e, 'This page could not be opened. Please try again.')));
  useEffect(() => { void load(); }, [id, k]); // eslint-disable-line react-hooks/exhaustive-deps
  async function answer(decision: 'APPROVED' | 'DECLINED') {
    if (name.trim().length < 2) { setProblem('Enter your name first.'); document.getElementById('approval-name')?.focus(); return; }
    setBusy(decision); setProblem('');
    try { await apiSend(`/api/variation-approval/${encodeURIComponent(id)}`, 'POST', { k, decision, name, note }); await load(); window.scrollTo({ top: 0 }); }
    catch (e) { setProblem(userMessage(e as any, 'Your answer could not be saved. Please try again.')); }
    finally { setBusy(''); }
  }
  const approved = v?.answer === 'APPROVED' || ['APPROVED', 'INCLUDED_IN_CERT'].includes(v?.status || ''), declined = !approved && (v?.answer === 'DECLINED' || v?.status === 'REJECTED');
  return <main className="app-canvas min-h-screen px-4 py-8 sm:py-14"><div className="mx-auto w-full max-w-xl space-y-5">
    {gone ? <Card className="p-6"><h1 className="text-lg font-semibold text-ink-900 dark:text-white">This link cannot be used</h1><p className="mt-2 text-[15px] muted">{gone}</p></Card>
      : !v ? <Skeleton className="h-96"/> : <>
        <header><p className="text-[15px] font-semibold text-ink-900 dark:text-white">{v.company}</p><h1 className="page-title mt-4 break-words">{v.name}</h1><p className="mt-1.5 text-[15px] muted">{[`Variation ${v.number}`, v.job].filter(Boolean).join(' · ')}</p></header>
        {(approved || declined) && <Card className="flex items-start gap-3 p-4" ><Icon name={approved ? 'CheckCircle2' : 'X'} size={20} className={approved ? 'mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400' : 'mt-0.5 shrink-0 muted'}/><div role="status"><p className="text-[15px] font-semibold text-ink-900 dark:text-white">{approved ? 'This variation is approved' : 'This variation was declined'}</p>
          <p className="mt-0.5 text-[14px] muted">{v.answeredBy ? `${v.answeredBy}, ${date(v.answeredAt)}. ` : ''}{v.company} has been told.</p></div></Card>}
        <Card className="overflow-hidden"><table className="w-full text-[15px]"><thead className="sr-only"><tr><th>{v.amount < 0 ? 'Work taken out' : 'Extra work'}</th><th>Price</th></tr></thead><tbody className="divide-y divider">
          {v.lines.map((l, i) => <tr key={i}><td className="px-4 py-3 align-top"><span className="break-words font-medium">{l.description}</span><span className="block text-[13px] muted">{[l.qty !== 1 || l.unit ? `${l.qty} ${l.unit}`.trim() : '', l.detail].filter(Boolean).join(' · ')}</span></td><td className="whitespace-nowrap px-4 py-3 text-right align-top tabular-nums">{money(l.total, v.currency)}</td></tr>)}</tbody>
          <tfoot><tr className="border-t divider text-[17px] font-semibold text-ink-900 dark:text-white"><td className="px-4 py-4">Total</td><td className="whitespace-nowrap px-4 py-4 text-right tabular-nums">{money(v.amount, v.currency)}</td></tr></tfoot></table></Card>
        <dl className="space-y-2 text-[15px]">{v.reason && <div className="flex gap-2"><dt className="muted">Reason</dt><dd>{v.reason}</dd></div>}<div className="flex gap-2"><dt className="muted">Extra time</dt><dd>{v.days ? `${v.days} ${v.days === 1 ? 'day' : 'days'}` : 'None'}</dd></div></dl>
        {v.why && <p className="whitespace-pre-line text-[15px] leading-relaxed">{v.why}</p>}
        {!approved && !declined && <Card className="space-y-4 p-4">
          <label className="block"><span className="label !text-[14px]">Your name</span><input id="approval-name" className="input !h-11 text-[16px]" maxLength={120} autoComplete="name" value={name} onChange={e => { setName(e.target.value); setProblem(''); }}/></label>
          {declining && <label className="block"><span className="label !text-[14px]">What should change? (optional)</span><textarea className="input min-h-24 py-2 text-[16px]" maxLength={1000} value={note} onChange={e => setNote(e.target.value)}/></label>}
          {problem && <p role="alert" className="text-[14px] text-red-700 dark:text-red-300">{problem}</p>}
          <div className="grid gap-2 sm:grid-cols-2">{declining
            ? <><Button className="!h-11" onClick={() => setDeclining(false)}>Go back</Button><Button className="!h-11" variant="danger" loading={busy === 'DECLINED'} onClick={() => void answer('DECLINED')}>Decline variation</Button></>
            : <><Button className="!h-11 sm:order-2" variant="primary" loading={busy === 'APPROVED'} onClick={() => void answer('APPROVED')}>Approve {money(v.amount, v.currency)}</Button><Button className="!h-11" onClick={() => setDeclining(true)}>Decline</Button></>}</div>
          <p className="text-[13px] muted">{v.amount < 0 ? `Approving takes this work and its price out of your contract with ${v.company}.` : `Approving adds this work and its price to your contract with ${v.company}.`}</p></Card>}
        {(v.phone || v.email) && <p className="text-[14px] muted">Questions? Contact {v.company}{v.phone ? ` on ${v.phone}` : ''}{v.phone && v.email ? ' or' : ''}{v.email ? ` at ${v.email}` : ''}.</p>}
      </>}
  </div></main>;
}
