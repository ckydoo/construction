'use client';
/* Email a quotation or invoice to the client. Nothing goes out until the person has seen the address, the message and presses Send. */
import { useEffect, useRef, useState } from 'react';
import Link from '@/components/AppLink';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, ConfirmDialog, Drawer, Field, Icon, Skeleton } from './ui';
import { useToast } from './Providers';
import { useUnsavedGuard } from './useUnsavedGuard';
import { apiGet, apiSend, orgApi } from '@/lib/client';
import { userMessage } from '@/lib/user-message';
import { date } from '@/lib/format';
import { DOCUMENT_WORDS } from '@/lib/document-email';

type Sent = { to: string; at: string; by: string };
type Defaults = {
  to: string; clientName: string; subject: string; message: string; filename: string; draft: boolean;
  replyTo: string; copyTo: string; missingBankDetails: boolean; available: boolean; confirmed: boolean; sent: Sent[];
};
const newId = () => crypto.randomUUID();

export function SentHistory({ org, resource, id }: { org: string; resource: string; id: string }) {
  const { data } = useQuery<{ sent: Sent[] }>({ queryKey: ['sent', org, resource, id], queryFn: () => apiGet(orgApi(org, `records/${resource}/${id}/send?history=1`)) });
  if (!data?.sent.length) return null;
  return <div className="flex gap-2 border-b divider px-4 py-3 text-xs" data-testid="sent-history">
    <Icon name="Mail" size={14} className="mt-0.5 shrink-0 text-slate-400"/>
    <ul className="min-w-0 space-y-1">{data.sent.map((s, i) => <li key={i} className="break-words">Emailed to <span className="font-medium">{s.to}</span> on {date(s.at)}{s.by ? ` by ${s.by}` : ''}</li>)}</ul>
  </div>;
}

/** Sending needs a confirmed address, so the link is offered here, whatever was dismissed elsewhere. */
function ConfirmEmail({ email, recheck }: { email: string; recheck: () => Promise<boolean> }) {
  const [busy, setBusy] = useState<'' | 'link' | 'check'>(''), [note, setNote] = useState(''), [asked, setAsked] = useState(false);
  async function link() {
    setBusy('link'); setNote('');
    try {
      const r: any = await apiSend('/api/auth/resend-verification', 'POST', { email });
      setAsked(!!r.available);
      setNote(r.available ? `Open the link we sent to ${email}, then come back here. If it has not arrived, wait a minute and check your spam folder.` : 'We can’t send the link right now. You can still download the PDF and send it yourself.');
    } catch (e: any) { setNote(userMessage(e, 'We couldn’t send the link. Please try again.')); }
    finally { setBusy(''); }
  }
  async function check() {
    setBusy('check');
    try { if (!await recheck()) setNote(`${email} is not confirmed yet. Open the link in the email first.`); }
    finally { setBusy(''); }
  }
  return <div role="alert" data-testid="confirm-email" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">
    <p>Confirm your own email address, {email}, before sending to clients.</p>
    {note && <p aria-live="polite" className="mt-1.5">{note}</p>}
    <div className="mt-2.5 flex flex-wrap gap-2">
      <Button size="sm" icon="Mail" loading={busy === 'link'} disabled={!!busy} onClick={link}>{asked ? 'Send it again' : 'Send me the link'}</Button>
      {asked && <Button size="sm" loading={busy === 'check'} disabled={!!busy} onClick={check}>I have confirmed it</Button>}
    </div>
  </div>;
}

export default function SendDocument({ org, resource, row, open, onClose, onEdit }: {
  org: string; resource: 'estimates' | 'changeOrders' | 'arInvoices'; row: any; open: boolean; onClose: () => void; onEdit?: () => void;
}) {
  const { kind, sent } = DOCUMENT_WORDS[resource];
  const qc = useQueryClient(); const toast = useToast();
  const url = orgApi(org, `records/${resource}/${row?.id}/send`);
  const { data, error, refetch } = useQuery<Defaults>({ queryKey: ['send', org, resource, row?.id], queryFn: () => apiGet(url), enabled: open && !!row?.id, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
  const [form, setForm] = useState({ to: '', subject: '', message: '' });
  const [copy, setCopy] = useState(false); const [reviewed, setReviewed] = useState(false);
  const [sending, setSending] = useState(false); const [problem, setProblem] = useState(''); const [missing, setMissing] = useState<string[]>([]);
  const filled = useRef(false); const requestId = useRef('');
  useEffect(() => {
    if (!open) { filled.current = false; return; }
    if (!data || filled.current) return;
    filled.current = true; requestId.current = newId();
    setForm({ to: data.to, subject: data.subject, message: data.message }); setCopy(false); setReviewed(false); setProblem(''); setMissing([]);
  }, [open, data]);
  const dirty = open && filled.current && !!data && (form.to !== data.to || form.subject !== data.subject || form.message !== data.message);
  const { requestClose, dialog } = useUnsavedGuard(dirty, onClose);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value }));

  async function send() {
    if (sending) return;
    setSending(true); setProblem(''); setMissing([]);
    try {
      const r: any = await apiSend(url, 'POST', { ...form, copy, reviewed, requestId: requestId.current });
      toast.push({ tone: 'success', title: `${kind[0].toUpperCase()}${kind.slice(1)} emailed`, description: `Sent to ${r.to}` });
      qc.invalidateQueries(); onClose();
    } catch (e: any) {
      requestId.current = newId();
      setProblem(userMessage(e, 'We couldn’t send that email. Please try again.'));
      setMissing(Object.values(e?.details || {}).map(String));
      qc.invalidateQueries({ queryKey: ['records', org, resource] }); qc.invalidateQueries({ queryKey: ['record', org, resource, row.id] });
      void refetch();
    } finally { setSending(false); }
  }

  const blocked = !data?.available || !data.confirmed || !form.to.trim() || !form.subject.trim() || !form.message.trim() || (data.draft && !reviewed);
  return <><Drawer open={open} onClose={requestClose} title={`Email this ${kind}`} subtitle={row?.number}
    footer={<div className="flex justify-end gap-2"><Button onClick={requestClose}>Cancel</Button><Button variant="primary" icon="Send" loading={sending} disabled={blocked} onClick={send}>Send email</Button></div>}>
    {error ? <div role="alert" className="p-4 text-sm">{userMessage(error as any, 'We couldn’t prepare that email. Please try again.')} <button className="underline" onClick={() => refetch()}>Try again</button>
        {onEdit && <p className="mt-3"><Button size="sm" icon="Pencil" onClick={() => { onClose(); onEdit(); }}>Check the {kind} details</Button></p>}</div>
      : !data ? <div className="space-y-3 p-4"><Skeleton className="h-9"/><Skeleton className="h-9"/><Skeleton className="h-40"/></div>
      : <div className="space-y-4 p-4">
        {problem && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200">{problem}
          {missing.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5">{missing.map(m => <li key={m}>{m}</li>)}</ul>}
          {missing.length > 0 && onEdit && <p className="mt-2"><Button size="sm" icon="Pencil" onClick={() => { onClose(); onEdit(); }}>Edit {kind}</Button></p>}</div>}
        {!data.available && <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">Email is not available right now. You can still download the PDF and send it yourself.</p>}
        {!data.confirmed && <ConfirmEmail email={data.copyTo} recheck={async () => !!(await refetch()).data?.confirmed}/>}
        {data.missingBankDetails && <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">This invoice does not show your bank details, so your client will not know where to pay. <Link className="font-semibold underline" href={`/${org}/settings?tab=branding`}>Add them in Settings</Link>.</p>}
        <Field label="Client’s email address" fieldKey="to" required hint={data.to ? undefined : data.clientName ? `${data.clientName} has no email address saved.` : `This ${kind} has no client yet.`}>
          <input className="input" type="email" inputMode="email" autoComplete="off" value={form.to} onChange={set('to')} placeholder="client@example.com"/></Field>
        <Field label="Subject" fieldKey="subject" required><input className="input" maxLength={200} value={form.subject} onChange={set('subject')}/></Field>
        <Field label="Message" fieldKey="message" required><textarea className="input" style={{ minHeight: 240 }} maxLength={5000} value={form.message} onChange={set('message')}/></Field>
        <p className="flex items-center gap-2 rounded-lg border divider px-3 py-2 text-xs"><Icon name="Paperclip" size={14} className="shrink-0 text-slate-400"/><span className="min-w-0 break-all">{data.filename}</span></p>
        <label className="flex items-start gap-2.5 text-sm"><input type="checkbox" className="mt-0.5" checked={copy} onChange={e => setCopy(e.target.checked)}/><span>Send me a copy at {data.copyTo}</span></label>
        {data.draft && <label className="flex items-start gap-2.5 rounded-lg border divider bg-slate-50 p-3 text-sm dark:bg-ink-950/40"><input type="checkbox" className="mt-0.5" checked={reviewed} onChange={e => setReviewed(e.target.checked)}/>
          <span>I have checked the details and the amount. This {kind} is still a draft, so sending it also marks it as {sent}.</span></label>}
        {data.replyTo && <p className="text-xs muted">If your client replies, it goes to {data.replyTo}.</p>}
      </div>}
  </Drawer><ConfirmDialog {...dialog}/></>;
}
