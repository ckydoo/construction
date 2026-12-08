/* Separate endpoint and secret from sandbox. Disabled until the full billing
 * integration is deployed and explicitly enabled. */
import {ingestDodoTestWebhook,type DodoInboxEvent} from '@/lib/dodo-webhook-inbox';
import {dodoLiveConfig} from '@/lib/dodo-live-config';
import {createDodoReader} from '@/lib/dodo-provider';
import {dodoLiveBillingStore} from '@/lib/dodo-live-billing-store';
import {processDodoLiveEvent} from '@/lib/dodo-live-events';
import {supabaseAdmin} from '@/lib/supabase';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(req:Request) {
  const cfg=dodoLiveConfig();
  return ingestDodoTestWebhook(req,{
    enabled:cfg.ready,secret:cfg.secret,environment:'live',
    store:async(event:DodoInboxEvent)=>{
      const db=supabaseAdmin();
      const {error}=await db.from('dodo_webhook_inbox').insert(event);
      if (!error) return 'inserted';
      if (error.code!=='23505') throw new Error('Inbox insert failed');
      const {data,error:lookupError}=await db.from('dodo_webhook_inbox').select('event_type,payload_sha256')
        .eq('environment','live').eq('event_id',event.event_id).maybeSingle();
      if (lookupError || !data) throw new Error('Inbox lookup failed');
      return data.event_type===event.event_type && data.payload_sha256===event.payload_sha256 ? 'duplicate':'conflict';
    },
    process:async event=>{
      if (!cfg.ready) throw new Error('Dodo live billing is disabled');
      await processDodoLiveEvent(event,{provider:createDodoReader({environment:'live',apiKey:cfg.apiKey}),store:dodoLiveBillingStore()});
    },
    markProcessed:async event=>{
      const {data,error}=await supabaseAdmin().from('dodo_webhook_inbox').update({processed_at:new Date().toISOString()})
        .eq('environment','live').eq('event_id',event.event_id).eq('payload_sha256',event.payload_sha256).select('event_id').maybeSingle();
      if (error || !data) throw new Error('Inbox acknowledgement failed');
    },
  });
}
