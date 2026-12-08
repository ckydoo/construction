/* Separate from sandbox credentials. A live endpoint is never active by default.
 * This is a server-only configuration; do not include these values in responses. */
export function dodoLiveConfig() {
  const apiKey = process.env.DODO_LIVE_API_KEY || '';
  const secret = process.env.DODO_LIVE_WEBHOOK_SECRET || '';
  const ready = process.env.DODO_LIVE_BILLING_ENABLED === 'true'
    && process.env.BILLING_ATOMIC_SETTLEMENT_ENABLED === 'true'
    && process.env.BILLING_RAIL_GUARD_ENABLED === 'true'
    && /^dodo_live_[^\s]+$/.test(apiKey) && Boolean(secret);
  return { ready, apiKey, secret };
}
