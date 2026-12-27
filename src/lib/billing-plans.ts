/* MYLA subscription catalogue. One price book, everywhere: USD 6/14/26 per
 * organisation per month. Prices are exclusive of VAT/tax; the existing FX
 * settings may display a ZWG equivalent but never change the settled amount. */
import { MODULES } from './catalog';
import { RESOURCES } from './resources';

export type PlanId = 'STARTER' | 'PRO' | 'ENTERPRISE';
export type BillingStatus =
  | 'trial_required' | 'comped' | 'trialing' | 'active' | 'past_due' | 'grace' | 'locked'
  | 'cancelled' | 'switch_pending';

export const TRIAL_DAYS = 7;
export const GRACE_DAYS = 3;
export const BILLING_CURRENCY = 'USD';
export const PRICE_BOOK_VERSION = 'USD_6_14_26_V1';
export const PLAN_CHANGE_POLICY = 'upgrade_immediate_prorated_downgrade_period_end';

/** How much time one payment covers. */
export type BillingTerm = 'MONTHLY' | 'QUARTERLY' | 'ANNUAL';
export const TERMS: Record<BillingTerm, { months: number; label: string; per: string }> = {
  MONTHLY: { months: 1, label: 'Monthly', per: 'month' },
  QUARTERLY: { months: 3, label: 'Quarterly', per: '3 months' },
  ANNUAL: { months: 12, label: 'Annual', per: 'year' },
};
export const TERM_IDS = Object.keys(TERMS) as BillingTerm[];
export const isTerm = (v: unknown): v is BillingTerm => typeof v === 'string' && (TERM_IDS as string[]).includes(v);
/** Term of an invoice or subscription; those from before longer terms are monthly. */
export const termOf = (metadata: Record<string, any> | null | undefined): BillingTerm => isTerm(metadata?.term) ? metadata!.term : 'MONTHLY';
/** Price in US cents. Quarterly is 10% off; annual costs ten months. The same
 * table is enforced by settle_dodo_payment in the database. */
const PRICES: Record<PlanId, Record<BillingTerm, number>> = {
  STARTER: { MONTHLY: 600, QUARTERLY: 1620, ANNUAL: 6000 },
  PRO: { MONTHLY: 1400, QUARTERLY: 3780, ANNUAL: 14000 },
  ENTERPRISE: { MONTHLY: 2600, QUARTERLY: 7020, ANNUAL: 26000 },
};

export type PlanDef = {
  id: PlanId;
  name: string;
  priceUsd: number;
  maxUsers: number | null;
  maxProjects: number | null;
  modules: string[] | '*';
  features: string[];
  support: string;
  contactSales?: boolean;
};

const ALL_MODULE_IDS = MODULES.map(m => m.id);

export const STARTER_MODULE_IDS: readonly string[] = [
  'dashboard','company','crm','pipeline','estimating','projects','contracts',
  'documents','finance','wallets','hr','time','reports',
];
const STARTER_MODULES = STARTER_MODULE_IDS.filter(id => ALL_MODULE_IDS.includes(id));
const STARTER_RESOURCE_IDS = RESOURCES
  .filter(r => r.module && STARTER_MODULES.includes(r.module))
  .map(r => r.id);

export const PLANS: readonly PlanDef[] = [
  {
    id: 'STARTER', name: 'Starter', priceUsd: 6,
    maxUsers: 6, maxProjects: 15, modules: STARTER_MODULES,
    features: ['Start with just the job-to-cash loop — add sections any time', 'Up to 6 users', 'Up to 15 active projects', 'Guided first-job setup', 'Standard support'],
    support: 'Standard support',
  },
  {
    id: 'PRO', name: 'Pro', priceUsd: 14,
    maxUsers: 25, maxProjects: 35, modules: '*',
    features: ['All 32 sections and 49 lists', 'Up to 25 users', 'Up to 35 active projects',
      'Tenant-branded financial PDFs', 'Advanced roles and reporting', 'Document library', 'Standard support'],
    support: 'Standard support',
  },
  {
    id: 'ENTERPRISE', name: 'Enterprise', priceUsd: 26,
    maxUsers: null, maxProjects: null, modules: '*',
    features: ['Everything in Pro', 'Unlimited users and projects', 'Guided onboarding',
      'Priority support', 'Custom branding', 'Dedicated account assistance'],
    support: 'Priority support', contactSales: true,
  },
];

export const PLAN_MAP: Record<PlanId, PlanDef> = Object.fromEntries(PLANS.map(p => [p.id, p])) as Record<PlanId, PlanDef>;
export const PLAN_IDS = PLANS.map(p => p.id);
export const PLAN_RANK: Record<PlanId, number> = { STARTER: 1, PRO: 2, ENTERPRISE: 3 };
export const isPlanId = (v: unknown): v is PlanId => typeof v === 'string' && (PLAN_IDS as string[]).includes(v);

export function planRank(plan: PlanId): number { return PLAN_RANK[plan] || 1; }
export function planChangeDirection(from: PlanId, to: PlanId): 'same' | 'upgrade' | 'downgrade' {
  const delta = planRank(to) - planRank(from);
  return delta > 0 ? 'upgrade' : delta < 0 ? 'downgrade' : 'same';
}
/** Prorated upgrade difference for the unused portion of a paid period. */
export function prorationForUpgrade(
  from: PlanId,
  to: PlanId,
  periodStart: string | Date | null | undefined,
  periodEnd: string | Date | null | undefined,
  now: Date | string = new Date(),
  term: BillingTerm = 'MONTHLY',
): number {
  const difference = (planAmountMinor(to, term) - planAmountMinor(from, term)) / 100;
  if (difference <= 0 || !periodStart || !periodEnd) return 0;
  const start = new Date(periodStart).getTime();
  const end = new Date(periodEnd).getTime();
  const at = new Date(now).getTime();
  const total = end - start;
  if (!Number.isFinite(total) || total <= 0) return 0;
  const remaining = Math.max(0, Math.min(total, end - at));
  const fraction = remaining / total;
  return Math.round((difference * fraction + Number.EPSILON) * 100) / 100;
}

/** Sections every free trial can use, whichever plan was picked. When the trial
 * ends they follow the plan again: hidden on Starter, with the records kept. */
export const TRIAL_MODULE_IDS: readonly string[] = ['payroll', 'vendors', 'procurement'];
const onTrial = (status?: string | null) => status === 'trialing' || status === 'trial_required';

/** Lists a company can reach. Pass the subscription status so a trial counts. */
export function planResourceIds(plan: PlanId, status?: string | null): string[] {
  if (plan !== 'STARTER') return RESOURCES.map(r => r.id);
  return onTrial(status)
    ? [...STARTER_RESOURCE_IDS, ...RESOURCES.filter(r => r.module && TRIAL_MODULE_IDS.includes(r.module)).map(r => r.id)]
    : [...STARTER_RESOURCE_IDS];
}
export function planModuleIds(plan: PlanId, status?: string | null): string[] {
  const p = PLAN_MAP[plan];
  if (p.modules === '*') return [...ALL_MODULE_IDS];
  return onTrial(status) ? [...new Set([...p.modules, ...TRIAL_MODULE_IDS])] : [...p.modules];
}
/** Union of rows a billing plan may expose; existing company/workspace config is
 * then intersected with this list at read time (never silently widened). */
export function entitledModules(plan: PlanId, configured: string[], status?: string | null): string[] {
  const allowed = planModuleIds(plan, status);
  return configured.filter(id => allowed.includes(id));
}
export function entitledResources(plan: PlanId, configured: string[], status?: string | null): string[] {
  const allowed = new Set(planResourceIds(plan, status));
  return configured.filter(id => allowed.has(id));
}
export function entitledLimits(plan: PlanId, configured: { users?: number; projects?: number; storageMb?: number }) {
  const p = PLAN_MAP[plan];
  // Paid tier limits govern seats and projects. Onboarding size defaults are
  // not purchased plan limits and must not reduce Starter/Pro entitlements.
  // Preserve existing configured behaviour for uncapped Enterprise.
  return {
    users: p.maxUsers ?? configured.users ?? 9999,
    projects: p.maxProjects ?? configured.projects ?? 9999,
    storageMb: configured.storageMb ?? 1024,
  };
}

/** Price in minor units and two-decimal fixed notation for DPO Pay / Paynow. */
export function planAmountMinor(plan: PlanId, term: BillingTerm = 'MONTHLY'): number { return PRICES[plan][term]; }
export function planAmountFixed(plan: PlanId, term: BillingTerm = 'MONTHLY'): string { return (PRICES[plan][term] / 100).toFixed(2); }
/** Longer terms are offered only when switched on; existing ones always renew. */
export const longTermsEnabled = () => process.env.BILLING_TERMS_ENABLED === 'true';
export function planLabel(plan: PlanId): string { return PLAN_MAP[plan].name; }

/** Status -> app access. Billing itself is always available to Owner/Admin.
 * `past_due`, `grace` and `switch_pending` are deliberately READ-ONLY: data is
 * preserved, nothing is deleted, and the workspace unlocks on payment. */
export function billingAllowsAccess(status: string | null | undefined): boolean {
  return ['comped','trialing','active','past_due','grace','switch_pending'].includes(String(status || ''));
}
export function billingAllowsWrite(status: string | null | undefined): boolean {
  return ['comped','trialing','active'].includes(String(status || ''));
}
export function billingNeedsPayment(status: string | null | undefined): boolean {
  return !billingAllowsAccess(status);
}
export function billingIsReadOnly(status: string | null | undefined): boolean {
  return billingAllowsAccess(status) && !billingAllowsWrite(status);
}
