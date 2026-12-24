/* Refreshes the Supabase Auth JWT on every request so Postgres RLS always sees
 * a valid `auth.uid()`. When billing is enabled, this is also the hard-lock
 * gate: Billing and meta remain reachable, every other org API/page is blocked
 * until the subscription is active. In shadow mode this adds zero DB queries. */
import { NextResponse, type NextRequest } from 'next/server';
import { aiSubscriptionAllowed, isWorkspaceAiApi, AI_UPGRADE_MESSAGE } from '@/lib/ai-entitlement';
import { bearerCredential } from '@/lib/bearer-auth';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';

const ACCESS_STATUSES = new Set(['comped','trialing','active','past_due','grace','switch_pending']);
const READ_ONLY_STATUSES = new Set(['past_due','grace','switch_pending']);
const RESERVED = new Set([
  'api','auth','onboarding','login','register','setup','_next','favicon.ico',
  'webhooks','cron','qa','billing','invite','accept-invite','platform','maintenance',
  'solutions','preview','variation-approval','reset-password','verify-email','legal','company',
]);
const SAFE_METHODS = new Set(['GET','HEAD','OPTIONS']);

const truthy = (value: unknown) => String(value || '').trim().toLowerCase() === 'true';

function billingMode(): 'off' | 'qa' | 'live' | 'misconfigured' {
  const enabled = truthy(process.env.BILLING_ENABLED);
  const vercel = String(process.env.VERCEL || '') === '1'
    || /vercel\.app/i.test(String(process.env.NEXT_PUBLIC_APP_URL || ''));
  const qa = truthy(process.env.BILLING_QA_MODE) && !vercel;
  if (!enabled) return qa ? 'qa' : 'off';
  if (qa) return 'qa';
  const paynowReady = Boolean(String(process.env.PAYNOW_INTEGRATION_ID || '').trim()
    && String(process.env.PAYNOW_INTEGRATION_KEY || '').trim());
  const token = String(process.env.DPO_COMPANY_TOKEN || '').trim();
  const service = String(process.env.DPO_SERVICE_TYPE || '').trim()
    || String(process.env.DPO_SERVICE_TYPE_NAME || '').trim();
  const callback = String(process.env.DPO_CALLBACK_SECRET || '').trim();
  const push = String(process.env.DPO_PUSH_SECRET || '').trim();
  const dpoReady = truthy(process.env.DPO_LIVE_MODE) && Boolean(token && service && callback && push);
  return paynowReady || dpoReady ? 'live' : 'misconfigured';
}
/* Maintenance gate — platform owner switch (/platform) or MAINTENANCE_MODE=true env.
 * Non-owners get the maintenance page (pages) or a 503 JSON (APIs). Platform
 * owners keep access so they can turn it off. Cached 15s per isolate. */
let maintenanceCache: { at: number; on: boolean } | null = null;
async function maintenanceOn(admin: any): Promise<boolean> {
  if (truthy(process.env.MAINTENANCE_MODE)) return true;
  if (maintenanceCache && Date.now() - maintenanceCache.at < 15_000) return maintenanceCache.on;
  try {
    const { data } = await admin.from('platform_settings').select('maintenance_mode').eq('id', 1).maybeSingle();
    const on = !!(data as any)?.maintenance_mode;
    maintenanceCache = { at: Date.now(), on };
    return on;
  } catch {
    return false; // fail open: a settings hiccup must not take the app down
  }
}

function copyCookies(from: NextResponse, to: NextResponse): NextResponse {
  for (const cookie of from.cookies.getAll()) to.cookies.set(cookie);
  return to;
}

export async function middleware(request: NextRequest) {
  // These routes authenticate machine credentials/signatures themselves. A cron
  // Bearer secret is not a Supabase user JWT and must not be rejected as one.
  if (request.nextUrl.pathname.startsWith('/api/cron/') || request.nextUrl.pathname.startsWith('/api/webhooks/')) {
    return NextResponse.next({ request: { headers: request.headers } });
  }
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
  const key = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '').trim();
  if (!url || !key) return NextResponse.next();

  let response = NextResponse.next({ request: { headers: request.headers } });
  const client = createServerClient(url, key, {
    cookies: {
      getAll() { return request.cookies.getAll(); },
      setAll(cookiesToSet: { name: string; value: string; options?: any }[]) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request: { headers: request.headers } });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
      },
    },
  });
  const credential = bearerCredential(request.headers.get('authorization'));
  if (credential.present && !credential.token) return NextResponse.json({ error: 'Invalid authorization header.' }, { status: 401 });
  const session = await client.auth.getUser(credential.token || undefined);
  if (credential.present && (session.error || !session.data?.user)) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '').trim();
  if (serviceKey) {
    const segments0 = request.nextUrl.pathname.split('/').filter(Boolean);
    const isApi0 = segments0[0] === 'api';
    const slug0 = decodeURIComponent((isApi0 ? segments0[1] : segments0[0]) || '');
    if (!slug0 || RESERVED.has(slug0)) return response; // landing/marketing/auth/platform/maintenance pass through
    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    if (session.data?.user) {
      const {data:company,error:companyError}=await admin.from('organizations').select('id').eq('slug',slug0).maybeSingle();
      if(companyError)return copyCookies(response,NextResponse.json({error:'Company access could not be checked.'},{status:503}));
      if(company){
        const {data:membership,error:membershipError}=await admin.from('memberships').select('role').eq('organization_id',company.id).eq('user_id',session.data.user.id).maybeSingle();
        if(membershipError)return copyCookies(response,NextResponse.json({error:'Company access could not be checked.'},{status:503}));
        if(membership){
          const {data:lifecycle,error:lifecycleError}=await admin.from('company_lifecycle').select('state').eq('organization_id',company.id).maybeSingle();
          if(lifecycleError)return copyCookies(response,NextResponse.json({error:'Company access could not be checked.'},{status:503}));
          if(lifecycle&&lifecycle.state!=='active'){
            if(isApi0)return copyCookies(response,NextResponse.json({error:'This company is deactivated. An Owner or Admin can manage it from Company controls.',code:'COMPANY_DEACTIVATED'},{status:423,headers:{'Cache-Control':'no-store'}}));
            return copyCookies(response,NextResponse.redirect(new URL(`/company/${encodeURIComponent(slug0)}`,request.url)));
          }
        }
      }
    }
    if (await maintenanceOn(admin)) {
      let isAdmin = false;
      if (session.data?.user) {
        const { data } = await admin.from('platform_admins').select('user_id')
          .eq('user_id', session.data.user.id).is('revoked_at', null).maybeSingle();
        isAdmin = !!data;
      }
      if (!isAdmin) {
        if (isApi0) {
          return copyCookies(response, NextResponse.json({
            error: 'MYLA is briefly offline for planned maintenance. Please try again shortly.',
            code: 'MAINTENANCE',
          }, { status: 503 }));
        }
        return copyCookies(response, NextResponse.redirect(new URL('/maintenance', request.url)));
      }
    }
  }

  const mode = billingMode();
  const aiApi=isWorkspaceAiApi(request.nextUrl.pathname);
  if (mode === 'off'&&!aiApi) return response;

  const segments = request.nextUrl.pathname.split('/').filter(Boolean);
  const isApi = segments[0] === 'api';
  const orgSlug = decodeURIComponent((isApi ? segments[1] : segments[0]) || '');
  const rest = segments.slice(isApi ? 2 : 1);
  if (!orgSlug || RESERVED.has(orgSlug)) return response;
  const billingPath = rest[0] === 'billing';
  const metaApi = isApi && rest[0] === 'meta';
  // The landing dashboard remains reachable; its UI shows a limited-access
  // state when billing is blocked. This does not exempt any business API.
  const dashboardPage = !isApi && rest.length === 1 && rest[0] === 'dashboard';
  if (billingPath || metaApi || dashboardPage || request.method === 'OPTIONS') return response;

  if (mode === 'misconfigured') {
    return copyCookies(response, NextResponse.json({
      error: 'Billing is misconfigured. BILLING_ENABLED=true requires live Paynow integration ID/key or a complete DPO_LIVE_MODE=true fallback with CompanyToken/ServiceType, callback secret and push secret; no charge or lock has been applied.',
    }, { status: 503 }));
  }
  if (!session.data?.user) return response; // route handlers return 401 themselves

  if (!serviceKey) {
    return copyCookies(response, NextResponse.json({ error: 'Billing enforcement needs SUPABASE_SERVICE_ROLE_KEY.' }, { status: 503 }));
  }
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data: orgRow } = await admin.from('organizations').select('id').eq('slug', orgSlug).maybeSingle();
  if (!orgRow?.id) return response;
  const { data: membership } = await admin.from('memberships').select('role')
    .eq('organization_id', orgRow.id).eq('user_id', session.data.user.id).maybeSingle();
  if (!membership) return response;
  const { data: sub } = await admin.from('billing_subscriptions').select('status')
    .eq('organization_id', orgRow.id).maybeSingle();
  const status = String(sub?.status || 'trial_required');
  const blocked = !ACCESS_STATUSES.has(status);
  const readOnly = READ_ONLY_STATUSES.has(status);

  if (isApi) {
    if(aiApi&&!aiSubscriptionAllowed(status))return copyCookies(response,NextResponse.json({error:AI_UPGRADE_MESSAGE,code:'AI_PAID_PLAN_REQUIRED',billingUrl:`/${orgSlug}/billing`},{status:402,headers:{'Cache-Control':'no-store'}}));
    if (blocked || (readOnly && !SAFE_METHODS.has(request.method))) {
      return copyCookies(response, NextResponse.json({
        error: blocked ? 'A paid MYLA subscription is required. Your data has not been deleted.' : 'This workspace is read-only while payment is overdue.',
        code: blocked ? 'BILLING_REQUIRED' : 'BILLING_READ_ONLY',
        status, billingUrl: `/${orgSlug}/billing`,
      }, { status: 402 }));
    }
    return response;
  }
  if (blocked) return copyCookies(response, NextResponse.redirect(new URL(`/${orgSlug}/billing`, request.url)));
  if (readOnly) return response; // AppShell displays the read-only banner.
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
