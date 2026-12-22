/* Server-only settings for Dodo card subscriptions. Never return these values
 * to a browser.
 *
 * `connected`: credentials are complete, so existing subscriptions keep being
 * synced and can be cancelled even while new sign-ups are switched off.
 * `ready`: new customers may subscribe as well. */
import { PLAN_IDS, TERM_IDS, type BillingTerm, type PlanId } from './billing-plans';

export type DodoEnvironment = 'test' | 'live';

export function dodoLiveConfig() {
  // Test mode writes real workspace billing, so it is refused on any Vercel
  // deployment: they all share the production database.
  const test = process.env.DODO_BILLING_TEST_MODE === 'true' && process.env.VERCEL !== '1' && !process.env.VERCEL_ENV;
  const environment: DodoEnvironment = test ? 'test' : 'live';
  const read = (name: string) => String(process.env[`DODO_${test ? 'TEST' : 'LIVE'}_${name}`] || '').trim();
  const apiKey = read('API_KEY');
  const secret = read('WEBHOOK_SECRET');
  const products = {
    STARTER: read('PRODUCT_STARTER'), PRO: read('PRODUCT_PRO'), ENTERPRISE: read('PRODUCT_ENTERPRISE'),
  } satisfies Record<PlanId, string>;
  // Longer terms are optional: without a valid product a term is not offered.
  const byTerm = Object.fromEntries(TERM_IDS.map(term => [term, term === 'MONTHLY' ? products
    : Object.fromEntries(PLAN_IDS.map(plan => [plan, read(`PRODUCT_${plan}_${term}`)]))])) as Record<BillingTerm, Record<PlanId, string>>;
  const ids = Object.values(products);
  const connected = new RegExp(`^dodo_${environment}_\\S+$`).test(apiKey) && Boolean(secret)
    && ids.every(id => /^pdt_[A-Za-z0-9_-]+$/.test(id)) && new Set(ids).size === PLAN_IDS.length;
  return { connected, ready: connected && process.env.DODO_LIVE_BILLING_ENABLED === 'true', environment, apiKey, secret, products, byTerm };
}

export function dodoPlanForProduct(byTerm: Record<BillingTerm, Record<PlanId, string>>, productId: unknown): { plan: PlanId; term: BillingTerm } | null {
  if (typeof productId !== 'string' || !productId) return null;
  const found = TERM_IDS.flatMap(term => PLAN_IDS.filter(plan => byTerm[term][plan] === productId).map(plan => ({ plan, term })));
  // One product set for two plans would make its payments ambiguous.
  return found.length === 1 ? found[0] : null;
}

/** Cards work in every country; Paynow is only for Zimbabwean companies. Settings
 * accepts free text, so common spellings are recognised and blank means Zimbabwe. */
export function isZimbabwe(country: unknown): boolean {
  return ['', 'ZW', 'ZWE', 'ZIMBABWE'].includes(String(country ?? '').trim().toUpperCase());
}
