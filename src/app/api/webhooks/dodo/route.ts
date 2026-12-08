import { ingestDodoTestWebhook, type DodoInboxEvent } from '@/lib/dodo-webhook-inbox';
import { supabaseAdmin } from '@/lib/supabase';
import { dodoSandboxConfig } from '@/lib/dodo-sandbox-config';
import { createDodoTestClient } from '@/lib/dodo-test-client';
import { dodoTestEventStore } from '@/lib/dodo-test-event-store';
import { processDodoTestEvent } from '@/lib/dodo-test-events';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Isolated test observations only. Never updates actual billing or entitlements. */
export async function POST(req: Request) {
  const cfg = dodoSandboxConfig();
  return ingestDodoTestWebhook(req, {
    enabled: cfg.ready,
    secret: cfg.secret,
    store: async (event: DodoInboxEvent) => {
      const db = supabaseAdmin();
      const { error } = await db.from('dodo_webhook_inbox').insert(event);
      if (!error) return 'inserted';
      if (error.code !== '23505') throw new Error('Inbox insert failed');
      const { data, error: lookupError } = await db.from('dodo_webhook_inbox')
        .select('event_type,payload_sha256').eq('environment', event.environment).eq('event_id', event.event_id).maybeSingle();
      if (lookupError || !data) throw new Error('Inbox lookup failed');
      return data.event_type === event.event_type && data.payload_sha256 === event.payload_sha256 ? 'duplicate' : 'conflict';
    },
    process: async event => {
      if (!cfg.ready) throw new Error('Sandbox disabled');
      await processDodoTestEvent(event, { provider: createDodoTestClient(cfg.apiKey), store: dodoTestEventStore(cfg.orgId), allowedOrganizationId: cfg.orgId });
    },
    markProcessed: async event => {
      const { data, error } = await supabaseAdmin().from('dodo_webhook_inbox')
        .update({ processed_at: new Date().toISOString() }).eq('environment', 'test').eq('event_id', event.event_id).eq('payload_sha256', event.payload_sha256).select('event_id').maybeSingle();
      if (error || !data) throw new Error('Inbox acknowledgement failed');
    },
  });
}
