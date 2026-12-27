/* Keeps pages from going back to hundreds of database calls, and checks the
 * approval buttons and reports added with that work. Run: npx tsx scripts/page-speed-qa.ts */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as entitlement from '../src/lib/ai-entitlement';
import { allowedWorkflowActions } from '../src/lib/workflow';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap(f => f.isDirectory() ? files(`${dir}/${f.name}`) : f.name.endsWith('.tsx') ? [`${dir}/${f.name}`] : []);
const plain = [...files('src/components'), ...files('src/app/[org]')].filter(f => !f.endsWith('/AppLink.tsx') && readFileSync(f, 'utf8').includes("'next/link'"));
assert.deepEqual(plain, [], 'workspace pages use AppLink, which does not fetch pages before a click');

// The sign-in gate: lookups that can run together do, and nothing is skipped.
const reply = (status: number, extra = {}) => ({ status, cookies: { getAll: () => [], set: () => {} }, ...extra });
async function gate(path: string, opts: { cookie?: string; user?: string | null; status?: string; state?: string } = {}) {
  const calls: { table: string; round: number }[] = []; let round = 0, open = false;
  const answer = (table: string, data: any) => { if (!open) { open = true; round++; setTimeout(() => { open = false; }, 5); } calls.push({ table, round }); return new Promise(r => setTimeout(() => r({ data }), 10)); };
  const rows: any = { organizations: { id: 'o' }, memberships: { role: 'OWNER' }, company_lifecycle: opts.state ? { state: opts.state } : null, billing_subscriptions: { status: opts.status || 'trialing' }, platform_settings: { maintenance_mode: false } };
  const client = { from: (table: string) => { const q: any = { select: () => q, eq: () => q, is: () => q, maybeSingle: () => answer(table, rows[table]) }; return q; } };
  const mocks: any = {
    'next/server': { NextResponse: { next: () => reply(200), json: (_: any, o: any) => reply(o?.status || 200), redirect: (u: URL) => reply(307, { url: String(u) }) } },
    '@/lib/ai-entitlement': entitlement, '@/lib/bearer-auth': { bearerCredential: () => ({ present: false }) },
    '@supabase/ssr': { createServerClient: () => ({ auth: { getUser: () => answer('auth', { user: opts.user === null ? null : { id: 'u' } }) } }) },
    '@supabase/supabase-js': { createClient: () => client },
  };
  const out: any = {};
  vm.runInNewContext(ts.transpileModule(readFileSync('src/middleware.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports: out, require: (id: string) => mocks[id], URL, process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://db.test', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 's', BILLING_QA_MODE: 'true' } } });
  const url = 'https://app.test' + path;
  const res = await out.middleware({ nextUrl: new URL(url), url, method: 'GET', headers: new Headers(), cookies: { getAll: () => [{ name: opts.cookie ?? 'sb-abc-auth-token.0', value: 'x' }], set: () => {} } });
  return { ...res, calls: calls.length, rounds: round };
}

(async () => {
  const good = await gate('/api/co/records/clients');
  assert.equal(good.status, 200); assert.equal(good.rounds, 2, 'two rounds of lookups'); assert.ok(good.calls <= 6, `${good.calls} calls`);
  for (const cookie of ['sb-abc-auth-token', 'something-else']) {
    assert.equal((await gate('/api/co/records/clients', { cookie, status: 'locked' })).status, 402, `${cookie}: unpaid stays blocked`);
    assert.equal((await gate('/api/co/records/clients', { cookie, state: 'deactivated' })).status, 423, `${cookie}: closed company stays closed`);
  }
  assert.equal((await gate('/api/platform/public-config')).calls, 0);
  assert.equal((await gate('/api/co/records/clients', { user: null, status: 'locked' })).status, 200, 'the route itself answers 401');

  const { approvalActions } = await import('../src/components/ApprovalButtons');
  assert.deepEqual(approvalActions('timesheets', 'SUBMITTED', 'OWNER').map(a => a.label), ['Approve', 'Send back']);
  assert.deepEqual(approvalActions('timesheets', 'SUBMITTED', 'FINANCE_MANAGER'), []);
  assert.deepEqual(approvalActions('timesheets', 'APPROVED', 'OWNER'), []);
  assert.ok(allowedWorkflowActions('rfis', 'OPEN', 'OWNER').length); assert.deepEqual(approvalActions('rfis', 'OPEN', 'OWNER'), []);

  const reports = readFileSync('src/app/[org]/reports/page.tsx', 'utf8');
  assert.ok(reports.includes("resource:'contracts'") && reports.includes("resource:'changeOrders'"));
  console.log('PASS page speed: links, sign-in gate, approval buttons, reports.');
})().catch(e => { console.error(e); process.exitCode = 1; });
