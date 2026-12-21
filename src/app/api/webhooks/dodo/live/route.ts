/* Dodo's live webhook. It only announces that something changed: the facts are
 * read back from Dodo's API. Failures return an error so Dodo delivers again. */
import { ingestDodoTestWebhook, type DodoInboxEvent } from '@/lib/dodo-webhook-inbox';
import { dodoLiveConfig } from '@/lib/dodo-live-config';
import { processDodoWebhook } from '@/lib/dodo-billing';
import { supabaseAdmin } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: Request) {
  const cfg = dodoLiveConfig();
  const inbox = () => supabaseAdmin().from('dodo_webhook_inbox');
  return ingestDodoTestWebhook(req, {
    enabled: cfg.connected, secret: cfg.secret, environment: cfg.environment,
    store: async (event: DodoInboxEvent) => {
      const { error } = await inbox().insert(event);
      if (!error) return 'inserted';
      if (error.code !== '23505') throw new Error('Inbox insert failed');
      const { data, error: lookupError } = await inbox().select('event_type,payload_sha256')
        .eq('environment', event.environment).eq('event_id', event.event_id).maybeSingle();
      if (lookupError || !data) throw new Error('Inbox lookup failed');
      return data.event_type === event.event_type && data.payload_sha256 === event.payload_sha256 ? 'duplicate' : 'conflict';
    },
    process: async event => {
      try { await processDodoWebhook((event.payload.data || {}) as Record<string, string>); }
      catch (e) { console.error('[dodo-webhook]', event.event_type, e); throw e; }
    },
    markProcessed: async event => {
      const { data, error } = await inbox().update({ processed_at: new Date().toISOString() })
        .eq('environment', event.environment).eq('event_id', event.event_id).eq('payload_sha256', event.payload_sha256)
        .select('event_id').maybeSingle();
      if (error || !data) throw new Error('Inbox acknowledgement failed');
    },
  });
}
