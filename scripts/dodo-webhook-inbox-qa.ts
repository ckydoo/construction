import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { ingestDodoTestWebhook, type DodoInboxEvent } from '../src/lib/dodo-webhook-inbox';

async function main() {
  const key = Buffer.from('testing-only-dodo-signature-key');
  const secret = `whsec_${key.toString('base64')}`;
  const entries = new Map<string, DodoInboxEvent>();
  let writes = 0;
  const store = async (event: DodoInboxEvent) => {
    writes++;
    const old = entries.get(event.event_id);
    if (old) return old.payload_sha256 === event.payload_sha256 ? 'duplicate' as const : 'conflict' as const;
    entries.set(event.event_id, event); return 'inserted' as const;
  };
  const req = (body = '{"type":"payment.succeeded","data":{"payment_id":"pay_test"}}', valid = true) => {
    const timestamp = String(Math.floor(Date.now() / 1000)), id = 'msg_1';
    const sig = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
    return new Request('https://example.test/api/webhooks/dodo', { method: 'POST', body,
      headers: { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': `v1,${valid ? sig : Buffer.alloc(32).toString('base64')}` } });
  };
  assert.equal((await ingestDodoTestWebhook(req(), { enabled: false, secret, store })).status, 503);
  assert.equal(writes, 0);
  assert.equal((await ingestDodoTestWebhook(req(undefined, false), { enabled: true, secret, store })).status, 401);
  assert.equal(writes, 0);
  assert.equal((await ingestDodoTestWebhook(req('not json'), { enabled: true, secret, store })).status, 400);
  assert.equal((await ingestDodoTestWebhook(req(), { enabled: true, secret, store })).status, 503);
  assert.equal(entries.size, 1);
  assert.deepEqual(entries.get('msg_1')?.payload, { type: 'payment.succeeded', data: { payment_id: 'pay_test' } });
  assert.equal((await ingestDodoTestWebhook(req(), { enabled: true, secret, store })).status, 503);
  assert.equal(entries.size, 1);
  assert.equal((await ingestDodoTestWebhook(req('{"type":"payment.failed"}'), { enabled: true, secret, store })).status, 409);
  assert.equal((await ingestDodoTestWebhook(req('a'.repeat(256 * 1024 + 1)), { enabled: true, secret, store })).status, 413);
  assert.equal((await ingestDodoTestWebhook(req(), { enabled: true, secret, store: async () => { throw Error('private error'); } })).status, 503);
  console.log('Dodo test webhook inbox checks passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
