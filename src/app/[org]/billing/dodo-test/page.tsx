'use client';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiSend, orgApi } from '@/lib/client';
import { Badge, Button, Card, CardHead } from '@/components/ui';

/** Explicitly separate from real billing: test payments never unlock access. */
export default function DodoTestPage() {
  const { org } = useParams<{org:string}>();
  const qc = useQueryClient();
  const [plan,setPlan] = useState('STARTER');
  const [confirmed,setConfirmed] = useState(false);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const key = ['dodo-test',org];
  const { data, isLoading, isError, refetch } = useQuery<any>({queryKey:key,queryFn:()=>apiGet(orgApi(org,'billing/dodo-test')),retry:false});
  async function action(actionName:'checkout'|'cancel'|'close') {
    setBusy(true); setMessage('');
    try {
      const result = await apiSend(orgApi(org,'billing/dodo-test'),'POST',{action:actionName,planId:plan,confirmTest:confirmed});
      if (result.url) { window.location.assign(result.url); return; }
      setMessage(result.message || 'Test updated.');
      await qc.invalidateQueries({queryKey:key});
    } catch { setMessage('The test request failed or its outcome is unknown. Refresh and check Dodo before trying again.'); }
    finally { setBusy(false); }
  }
  if (isLoading) return <p>Loading Dodo test…</p>;
  if (isError) return <Card><div className="space-y-3 p-4"><p>Dodo test is unavailable or not configured for this workspace.</p><Button onClick={()=>refetch()}>Retry</Button></div></Card>;
  const a = data?.attempt;
  return <div className="space-y-4"><div><h1 className="heading">Dodo sandbox test</h1><p className="caption mt-1">Test mode only. Test payments do not change your real subscription, invoices or access.</p></div>
    <Card><CardHead title="Test checkout" subtitle="No real payment is taken by this test integration."/><div className="space-y-3 p-4">
      <label className="block text-sm">Plan <select value={plan} onChange={e=>setPlan(e.target.value)} className="ml-2 rounded border p-2"><option value="STARTER">Starter — USD 6/month</option><option value="PRO">Pro — USD 14/month</option><option value="ENTERPRISE">Enterprise — USD 26/month</option></select></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I understand this is a test subscription and does not pay my MYLA bill.</label>
      <Button disabled={!confirmed || Boolean(a && a.state !== 'closed')} loading={busy} onClick={()=>action('checkout')}>Start test checkout</Button>
      {a && a.state !== 'closed' && <p className="text-xs muted">An existing test attempt must be reconciled before another checkout can be started.</p>}
    </div></Card>
    <Card><CardHead title="Test status"/><div className="space-y-3 p-4">{a ? <><p className="text-sm">Plan: {a.plan_id} · Attempt: {a.state}</p><p className="text-sm">Provider status: {a.provider_status || 'waiting for webhook'} <Badge tone="blue">Test</Badge></p><p className="text-sm">Cancellation scheduled: {a.cancel_at_period_end ? 'Yes' : 'No'}</p>
      {a.subscription_id && a.state !== 'closed' && <Button disabled={busy || a.cancel_at_period_end || ['cancelled','expired','failed'].includes(a.provider_status)} onClick={()=>action('cancel')}>Cancel test at period end</Button>}
      {a.state !== 'closed' && ['cancelled','expired','failed'].includes(a.provider_status) && <Button disabled={busy} onClick={()=>action('close')}>Archive ended test</Button>}</> : <p className="text-sm">No test checkout yet.</p>}
      <Button variant="ghost" onClick={()=>refetch()}>Refresh test status</Button>
      {data?.payments?.length > 0 && <ul className="space-y-1 text-xs">{data.payments.map((p:any)=><li key={p.payment_id}>Test payment {p.payment_id}: USD {(p.total_minor/100).toFixed(2)} including tax</li>)}</ul>}
    </div></Card>{message && <p role="status" className="text-sm">{message}</p>}</div>;
}
