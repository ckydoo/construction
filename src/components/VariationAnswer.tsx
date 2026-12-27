'use client';
/* Lets a signed-in client approve or decline a variation, as the emailed link does. */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Icon } from './ui';
import { useToast } from './Providers';
import { apiSend, orgApi } from '@/lib/client';
import { date, money } from '@/lib/format';
import { userMessage } from '@/lib/user-message';

export default function VariationAnswer({ org, row }: { org: string; row: any }) {
  const qc = useQueryClient(), toast = useToast();
  const [declining, setDeclining] = useState(false), [note, setNote] = useState(''), [busy, setBusy] = useState(''), [problem, setProblem] = useState('');
  const price = money(row.amount, row.currency || 'USD'), box = 'border-b divider px-4 py-4';
  if (row.clientDecision) return <div className={`flex items-start gap-3 ${box}`} role="status"><Icon name={row.clientDecision === 'APPROVED' ? 'CheckCircle2' : 'X'} size={18} className="mt-0.5 shrink-0 muted"/>
    <p className="text-sm"><span className="font-semibold">{row.clientDecision === 'APPROVED' ? 'You approved this variation' : 'You declined this variation'}</span><span className="block muted">{row.clientDecisionBy}, {date(row.clientDecisionAt)}{row.clientNote ? `. ${row.clientNote}` : ''}</span></p></div>;
  if (!['SUBMITTED', 'UNDER_REVIEW'].includes(String(row.status))) return null;
  async function answer(decision: 'APPROVED' | 'DECLINED') {
    setBusy(decision); setProblem('');
    try {
      await apiSend(orgApi(org, `variations/${encodeURIComponent(row.id)}/answer`), 'POST', { decision, note, updatedAt: row.updatedAt });
      toast.push({ tone: 'success', title: decision === 'APPROVED' ? 'Variation approved' : 'Variation declined', description: 'The builder has been told.' });
    } catch (e: any) { setProblem(userMessage(e, 'Your answer could not be saved. Please try again.')); }
    finally { await qc.invalidateQueries(); setBusy(''); }
  }
  return <section aria-label="Your answer" className={`space-y-3 ${box}`}>
    <div><h3 className="text-[15px] font-semibold text-ink-900 dark:text-white">{row.amount < 0 ? 'Do you agree to take this work out?' : 'Do you approve this extra work?'}</h3><p className="mt-0.5 text-sm muted">{row.amount < 0 ? `Approving takes this work and ${money(-row.amount, row.currency || 'USD')} out of your contract.` : `Approving adds this work and ${price} to your contract.`}</p></div>
    {declining && <label className="block"><span className="label">What should change? (optional)</span><textarea className="input min-h-20 py-2" maxLength={1000} value={note} onChange={e => setNote(e.target.value)}/></label>}
    {problem && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{problem}</p>}
    <div className="flex flex-wrap gap-2">{declining
      ? <><Button variant="danger" loading={busy === 'DECLINED'} onClick={() => void answer('DECLINED')}>Decline variation</Button><Button onClick={() => setDeclining(false)}>Go back</Button></>
      : <><Button variant="primary" loading={busy === 'APPROVED'} onClick={() => void answer('APPROVED')}>Approve {price}</Button><Button onClick={() => setDeclining(true)}>Decline</Button></>}</div>
  </section>;
}
