import { createHash } from 'node:crypto';
import { verifyDodoWebhookSignature } from './dodo-webhook-signature';

const MAX_BODY_BYTES = 256 * 1024;
export type DodoInboxEvent = { environment: 'test' | 'live'; event_id: string; event_type: string; payload: Record<string, unknown>; payload_sha256: string };
export type DodoInboxStore = (event: DodoInboxEvent) => Promise<'inserted' | 'duplicate' | 'conflict'>;

async function readBounded(req: Request): Promise<Buffer> {
  const length = req.headers.get('content-length');
  if (length && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES)) throw new Error('body too large');
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) { await reader.cancel(); throw new Error('body too large'); }
      chunks.push(value);
    }
    return Buffer.concat(chunks, size);
  } finally { reader.releaseLock(); }
}

/** Durable intake. Defaults to test; live requires a separate key and processor.
 * Without an explicitly supplied processor and
 * acknowledgement store it returns 503, even after persistence. */
export async function ingestDodoTestWebhook(req: Request, config: {
  enabled: boolean; secret?: string; store: DodoInboxStore;
  /** Default remains test. Live callers must explicitly select the live environment. */
  environment?: 'test' | 'live';
  // The sandbox route supplies a processor that only records test observations.
  // A real billing settlement processor has not been implemented.
  process?: (event: DodoInboxEvent) => Promise<void>;
  markProcessed?: (event: DodoInboxEvent) => Promise<void>;
}): Promise<Response> {
  if (!config.enabled || !config.secret) return Response.json({ error: 'Dodo test intake is not ready' }, { status: 503 });
  let raw: Buffer;
  try { raw = await readBounded(req); } catch { return Response.json({ error: 'Invalid webhook body' }, { status: 413 }); }
  const id = req.headers.get('webhook-id');
  if (!id || id.length > 200 || !verifyDodoWebhookSignature({
    body: raw, id, timestamp: req.headers.get('webhook-timestamp'), signature: req.headers.get('webhook-signature'), secret: config.secret,
  })) return Response.json({ error: 'Invalid webhook signature' }, { status: 401 });
  let payload: unknown;
  try { payload = JSON.parse(raw.toString('utf8')); } catch { return Response.json({ error: 'Invalid webhook payload' }, { status: 400 }); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
      typeof (payload as Record<string, unknown>).type !== 'string' || !(payload as Record<string, string>).type ||
      (payload as Record<string, string>).type.length > 200) return Response.json({ error: 'Invalid webhook payload' }, { status: 400 });
  const event = payload as Record<string, unknown>;
  const data = event.data && typeof event.data === 'object' && !Array.isArray(event.data) ? event.data as Record<string, unknown> : {};
  // Keep only provider resource IDs; never persist customer/card details from a
  // webhook. The processor must fetch authoritative details from the API.
  const safeData: Record<string, string> = {};
  for (const key of ['payment_id', 'subscription_id']) {
    if (typeof data[key] === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(data[key] as string)) safeData[key] = data[key] as string;
  }
  const inboxEvent: DodoInboxEvent = { environment: config.environment || 'test', event_id: id, event_type: event.type as string,
    payload: { type: event.type, data: safeData }, payload_sha256: createHash('sha256').update(raw).digest('hex') };
  try {
    const result = await config.store(inboxEvent);
    if (result === 'conflict') return Response.json({ error: 'Webhook event conflict' }, { status: 409 });
  } catch { return Response.json({ error: 'Webhook persistence failed' }, { status: 503 }); }
  if (!config.process || !config.markProcessed) return Response.json({ error: 'Dodo event processing is not enabled' }, { status: 503 });
  try {
    // Duplicate deliveries are deliberately processed again. The processor must
    // use an idempotent transaction, including after a lost acknowledgement.
    await config.process(inboxEvent);
    await config.markProcessed(inboxEvent);
    return Response.json({ received: true });
  } catch { return Response.json({ error: 'Dodo event processing failed' }, { status: 503 }); }
}
