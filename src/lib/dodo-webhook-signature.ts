import { createHmac, timingSafeEqual } from 'node:crypto';

/** Verify a Dodo Standard Webhooks signature over the exact request bytes.
 * This does not process events or provide replay/idempotency protection. */
export function verifyDodoWebhookSignature(input: {
  body: Buffer;
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  secret: string;
  nowSeconds?: number;
  toleranceSeconds?: number;
}): boolean {
  const { body, id, timestamp, signature, secret } = input;
  if (!id || !timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  const time = Number(timestamp);
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = input.toleranceSeconds ?? 300;
  if (!Number.isSafeInteger(time) || !Number.isFinite(now) || !Number.isFinite(tolerance) || tolerance < 0 || Math.abs(now - time) > tolerance) return false;
  const encoded = secret.startsWith('whsec_') ? secret.slice(6) : secret;
  if (!encoded || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) return false;
  const key = Buffer.from(encoded, 'base64');
  if (!key.length) return false;
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.`).update(body).digest();
  return signature.split(/\s+/).some(part => {
    const [version, value, ...extra] = part.split(',');
    if (version !== 'v1' || !value || extra.length || !/^[A-Za-z0-9+/]{43}=$/.test(value)) return false;
    const actual = Buffer.from(value, 'base64');
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  });
}
