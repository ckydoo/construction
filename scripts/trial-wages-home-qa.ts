/* Wages and Buying in the free trial, and Home asking for its data at once.
 * Run: npx tsx scripts/trial-wages-home-qa.ts */
import assert from 'node:assert/strict';
import { statSync, readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { resolveWorkspace, MODULES } from '../src/lib/catalog';
import { entitledModules, entitledResources, planModuleIds, planResourceIds } from '../src/lib/billing-plans';
import { earlyRequestsScript, homeNeeds, takeEarly } from '../src/lib/early-requests';

// Trial: Wages is open on every plan, and follows the plan once the trial ends.
for (const status of ['trial_required', 'trialing']) {
  assert.ok(planModuleIds('STARTER', status).includes('payroll'));
  for (const r of ['payRuns', 'expenses']) assert.ok(planResourceIds('STARTER', status).includes(r));
  for (const m of ['vendors', 'procurement']) assert.ok(planModuleIds('STARTER', status).includes(m), 'Buying is open in the trial');
  for (const r of ['vendors', 'purchaseOrders', 'requisitions', 'goodsReceipts']) assert.ok(planResourceIds('STARTER', status).includes(r));
  for (const m of ['inventory', 'equipment', 'jobCosting']) assert.ok(!planModuleIds('STARTER', status).includes(m), 'nothing else is added');
}
for (const status of ['active', 'past_due', 'grace', 'locked', 'cancelled', 'comped', undefined]) {
  assert.ok(!planModuleIds('STARTER', status).includes('payroll'), `${status}: Starter has no Wages`);
  assert.ok(!planModuleIds('STARTER', status).includes('procurement') && !planResourceIds('STARTER', status).includes('purchaseOrders'), `${status}: Starter has no Buying`);
  assert.ok(!planResourceIds('STARTER', status).includes('payRuns'));
}
assert.equal(planModuleIds('PRO', 'trialing').length, MODULES.length);
const team = resolveWorkspace({ companyType: 'GENERAL_CONTRACTOR', size: 'SMALL', setup: 'team', minimal: true });
assert.ok(entitledModules('STARTER', team.modules, 'trialing').includes('payroll') && entitledResources('STARTER', team.resources, 'trialing').includes('payRuns'));
assert.ok(team.modules.includes('payroll'), 'the choice is kept for when the company moves to Pro');

// Home asks only for what the role and the company may open.
const config = { modules: MODULES.map(m => m.id), resources: MODULES.flatMap(m => m.resources) };
assert.deepEqual(homeNeeds({ role: 'OWNER', config, allowed: true }), { overview: true, work: true, profitability: true, threeWay: true });
assert.ok(Object.values(homeNeeds({ role: 'OWNER', config, allowed: false })).every(x => !x), 'no data without access');
assert.equal(homeNeeds({ role: 'SAFETY_OFFICER', config, allowed: true }).profitability, false);
const client = homeNeeds({ role: 'CLIENT_EXTERNAL', config, allowed: true });
assert.deepEqual([client.overview, client.work, client.threeWay], [true, false, false]);

// The script written into the page.
const run = (pathname: string) => { const asked: string[] = [], window: any = {};
  vm.runInNewContext(earlyRequestsScript('co</script>', { role: 'OWNER', config, allowed: true }), { window, location: { pathname }, Date, fetch: (u: string) => { asked.push(u.split('/').pop()!); return Promise.resolve(u); } });
  return { asked, window }; };
assert.deepEqual(run('/co/dashboard').asked, ['meta?scope=page', 'overview', 'work-items', 'profitability', 'three-way-match']);
assert.deepEqual(run('/co/m/clients').asked, ['meta?scope=page']);
assert.ok(!earlyRequestsScript('co</script>', { role: 'OWNER', config, allowed: true }).includes('<'));

// Each early answer is used once, and never when old.
(globalThis as any).window = { __mylaEarly: { '/a': { at: Date.now(), response: Promise.resolve('a') }, '/old': { at: Date.now() - 60_000, response: Promise.resolve('old') } } };
assert.ok(takeEarly('/a')); assert.equal(takeEarly('/a'), null); assert.equal(takeEarly('/old'), null);

// Logos are on every page, so they stay small.
for (const [, file] of readFileSync('src/components/Logo.tsx', 'utf8').matchAll(/'\/brand\/([^']+)'/g)) assert.ok(statSync(`public/brand/${file}`).size < 100_000, file);
// Pages ask for the short company answer; only Settings asks for the full one.
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(f => f.isDirectory() ? files(`${dir}/${f.name}`) : f.name.endsWith('.tsx') ? [`${dir}/${f.name}`] : []);
for (const f of [...files('src/components'), ...files('src/app')]) assert.ok(!/orgApi\([^)]*'meta'\)/.test(readFileSync(f, 'utf8')), `${f} should ask for PAGE_META`);

console.log('Trial wages and Home speed checks passed');
