/* Explicit opt-in for a single workspace. This is a test console only; it does
 * not activate MYLA billing, and cannot use a live Dodo API key. */
export function dodoSandboxConfig() {
  const enabled = process.env.DODO_SANDBOX_ENABLED === 'true';
  const apiKey = process.env.DODO_TEST_API_KEY || '';
  const secret = process.env.DODO_TEST_WEBHOOK_SECRET || '';
  const orgId = process.env.DODO_SANDBOX_ORG_ID || '';
  const origin = process.env.DODO_SANDBOX_ORIGIN || '';
  const products = { STARTER: process.env.DODO_TEST_PRODUCT_STARTER || '', PRO: process.env.DODO_TEST_PRODUCT_PRO || '', ENTERPRISE: process.env.DODO_TEST_PRODUCT_ENTERPRISE || '' };
  let validOrigin = false;
  try { const u = new URL(origin); validOrigin = u.protocol === 'https:' && u.origin === origin && !u.username && !u.password; } catch { /* invalid */ }
  const ready = enabled && /^dodo_test_[^\s]+$/.test(apiKey) && Boolean(secret) &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(orgId) && validOrigin &&
    Object.values(products).every(p => /^pdt_[A-Za-z0-9_-]+$/.test(p));
  return { ready, apiKey, secret, orgId, origin, products };
}
