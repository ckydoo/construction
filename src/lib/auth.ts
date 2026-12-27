/* Authentication and workspace resolution.
 * Supabase Auth owns passwords, JWTs and sessions (no custom Session table).
 * Tenancy, roles and portal scoping are read from Postgres and re-checked by
 * every RLS policy. Nothing here grants access — it only describes the caller. */
import { cookies, headers } from 'next/headers';
import { bearerCredential } from './bearer-auth';
import { redirect } from 'next/navigation';
import { supabase, supabaseAdmin, hasSupabaseConfig } from './supabase';
import { resolveWorkspace, type WorkspaceConfig } from './catalog';
import { billingActive, getSubscription } from './billing';
import { getPlatformPublic } from './platform-public';
import { isPlatformAdminUser } from './platform-admin';
import {
  billingAllowsAccess, billingAllowsWrite, entitledLimits, entitledModules,
  entitledResources, isPlanId, planLabel, type BillingStatus, type PlanId,
} from './billing-plans';

export type Membership = { orgId: string; orgSlug: string; orgName: string; role: string; entityId: string | null };
export type AuthCtx = {
  userId: string; name: string; email: string; role: string; avatarColor: string;
  emailVerified: boolean; temporaryPassword: boolean;
  orgId: string; orgName: string; orgSlug: string; onboarded: boolean;
  org: any; config: WorkspaceConfig; entityId: string | null;
  memberships: Membership[];
  billing?: BillingAccess;
};

export type BillingAccess = {
  status: BillingStatus; planId: PlanId; access: boolean; writable: boolean;
  readOnly: boolean; comped: boolean; trialEndsAt: string | null;
  currentPeriodEnd: string | null; graceUntil: string | null;
};

type OrgRow = Record<string, any>;

function orgView(o: OrgRow): OrgRow {
  return {
    id: o.id, name: o.name, slug: o.slug,
    legalName: o.legal_name ?? null, regNumber: o.reg_number ?? null,
    country: o.country, baseCurrency: o.base_currency, localePack: o.locale_pack,
    companyType: o.company_type ?? null, size: o.size ?? null,
    headcount: o.headcount ?? null, revenueBand: o.revenue_band ?? null,
    onboarded: !!o.onboarded, config: o.config || {},
    createdById: o.created_by_id ?? null, createdAt: o.created_at, updatedAt: o.updated_at,
  };
}

export function parseOrgConfig(org: any): WorkspaceConfig {
  let raw: any = org?.config ?? {};
  if (typeof raw === 'string') { try { raw = JSON.parse(raw || '{}'); } catch { raw = {}; } }
  if (raw && Array.isArray(raw.modules) && raw.modules.length) return raw as WorkspaceConfig;
  return resolveWorkspace({
    companyType: org?.companyType || 'GENERAL_CONTRACTOR',
    size: org?.size || 'SMALL',
    qualifiers: [],
  });
}

function applyPlanEntitlements(config: WorkspaceConfig, planId: PlanId, status: BillingStatus): WorkspaceConfig {
  return {
    ...config,
    plan: planLabel(planId),
    modules: entitledModules(planId, Array.isArray(config.modules) ? config.modules : [], status),
    resources: entitledResources(planId, Array.isArray(config.resources) ? config.resources : [], status),
    limits: entitledLimits(planId, config.limits || {}),
  };
}

async function hydrateBilling(a: AuthCtx): Promise<AuthCtx> {
  if (!billingActive()) return a;
  const sub = await getSubscription(a.orgId);
  const status: BillingStatus = sub?.status || 'trial_required';
  const planId: PlanId = isPlanId(sub?.plan_id) ? sub.plan_id : 'STARTER';
  a.billing = {
    status, planId, access: billingAllowsAccess(status), writable: billingAllowsWrite(status),
    readOnly: billingAllowsAccess(status) && !billingAllowsWrite(status), comped: status === 'comped',
    trialEndsAt: sub?.trial_ends_at || null, currentPeriodEnd: sub?.current_period_end || null,
    graceUntil: sub?.grace_until || null,
  };
  a.config = applyPlanEntitlements(a.config, planId, status);
  return a;
}

/** The user a token says it is for. Only used to start lookups early, never to trust the caller. */
function claimedUser(token: string | null | undefined): string | null {
  try {
    const sub = JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString()).sub;
    return typeof sub === 'string' ? sub : null;
  } catch { return null; }
}

/** `slug` picks the company when the person belongs to more than one. */
export async function getAuth(slug?: string): Promise<AuthCtx | null> {
  // Always touch cookies, even when keys are missing: this keeps every page
  // that resolves auth dynamic (never statically prerendered as "logged out").
  await cookies();
  if (!hasSupabaseConfig()) return null;
  const sb = await supabase();
  const credential = bearerCredential((await headers()).get('authorization'));
  if (credential.present && !credential.token) return null;
  const token = credential.token || (await sb.auth.getSession()).data.session?.access_token;
  const claimed = claimedUser(token);
  if (!claimed) return null;
  // getUser validates the JWT with Supabase Auth; never trust decoded claims. The
  // two reads run beside it, under the caller's own row rules, and are thrown away
  // unless the confirmed user is the one they were made for.
  const [{ data: authData, error }, { data: profile }, { data: rows }] = await Promise.all([
    sb.auth.getUser(credential.token || undefined),
    sb.from('profiles').select('*').eq('id', claimed).maybeSingle(),
    sb.from('memberships').select('organization_id, role, entity_id, organizations(*)').eq('user_id', claimed),
  ]);
  if (error || !authData?.user || authData.user.id !== claimed) return null;
  const u = authData.user;
  // Email verification is optional. Supabase Auth confirmation only makes
  // password sign-in work; an admin-only app_metadata flag drives the quiet
  // dashboard reminder. Legacy accounts without the flag stay verified.
  const emailVerified = u.app_metadata?.email_verified !== false;
  if (!rows?.length) return null;

  const memberships: Membership[] = rows.map((m: any) => ({
    orgId: m.organization_id,
    orgSlug: m.organizations?.slug || '',
    orgName: m.organizations?.name || '',
    role: m.role,
    entityId: m.entity_id ?? null,
  }));
  const at = Math.max(0, memberships.findIndex(m => !!slug && m.orgSlug === slug));
  const primary = memberships[at];
  const org = orgView((rows[at] as any).organizations || {});
  const ctx: AuthCtx = {
    userId: u.id,
    name: profile?.name || String(u.user_metadata?.name || u.email || 'User').split('@')[0],
    email: profile?.email || u.email || '',
    role: primary.role,
    avatarColor: profile?.avatar_color || '#d97706', emailVerified, temporaryPassword: u.app_metadata?.temporary_password === true,
    orgId: org.id, orgName: org.name, orgSlug: org.slug, onboarded: org.onboarded,
    org, config: parseOrgConfig(org), entityId: primary.entityId, memberships,
  };
  return hydrateBilling(ctx);
}

export async function requireAuth(slug?: string): Promise<AuthCtx> {
  const a = await getAuth(slug); if (!a) redirect('/login'); return a;
}

export async function requireOrg(slug: string): Promise<AuthCtx> {
  const [a, platform] = await Promise.all([requireAuth(slug), getPlatformPublic()]);
  if (a.orgSlug !== slug) redirect(`/${a.orgSlug}/dashboard`);
  if (!a.onboarded) redirect('/onboarding');
  const maintenance = platform.maintenance
    && !(await isPlatformAdminUser(a.userId));
  if (maintenance) redirect('/maintenance');
  return a;
}

/** For API route handlers: returns null instead of redirecting. */
export async function apiAuth(slug?: string): Promise<AuthCtx | null> {
  const [a, platform] = await Promise.all([getAuth(slug), getPlatformPublic()]);
  if (!a) return null;
  if (platform.maintenance && !(await isPlatformAdminUser(a.userId))) return null;
  // Not a member of the company asked for: refuse, never answer for another one.
  if (slug && a.orgSlug !== slug) return null;
  return a;
}

export function slugify(name: string): string {
  return name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'workspace';
}

export async function uniqueSlug(name: string): Promise<string> {
  const base = slugify(name);
  const admin = supabaseAdmin();
  const { data } = await admin.from('organizations').select('slug').like('slug', `${base}%`);
  const taken = new Set((data || []).map(r => r.slug));
  if (!taken.has(base)) return base;
  let i = 2; while (taken.has(`${base}-${i}`)) i++;
  return `${base}-${i}`;
}

/** Establish a Supabase Auth session and write its cookies to the response. */
export async function signIn(email: string, password: string, captchaToken?: string): Promise<{ userId: string; email: string | null; emailConfirmedAt: string | null } | null> {
  const sb = await supabase();
  const { data, error } = await sb.auth.signInWithPassword({ email, password, options: captchaToken ? { captchaToken } : undefined });
  if (error || !data.user) return null;
  return { userId: data.user.id, email: data.user.email || null, emailConfirmedAt: data.user.email_confirmed_at || null };
}

export async function signOut(): Promise<void> {
  const sb = await supabase();
  await sb.auth.signOut();
}
