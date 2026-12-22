import assert from 'node:assert/strict';
import { statusLabel } from '../src/lib/labels';
import { money } from '../src/lib/format';
import { MODULES, OFFERED_MODULES, OFFERED_QUALIFIERS, resolveWorkspace } from '../src/lib/catalog';
import { RESOURCES } from '../src/lib/resources';
import { PLAN_MAP } from '../src/lib/billing-plans';

// Codes become words; short forms and typed text stay as they are.
assert.equal(statusLabel('PARTIALLY_PAID'), 'Partially paid');
assert.equal(statusLabel('RTGS'), 'RTGS');
assert.equal(statusLabel('NEC4 ECC'), 'NEC4 ECC');
assert.equal(statusLabel('Commercial building'), 'Commercial building');
for (const r of RESOURCES) for (const s of r.statusOptions || []) assert.ok(!/_|^[A-Z]{2,}$/.test(statusLabel(s)), `${r.id}: ${s}`);

// One currency sign, minus in front, short or full.
assert.equal(money(1500000, 'USD', true).replace(/\s/g, ' '), 'US$1.5M');
assert.equal(money(-1500000, 'USD', true), '-US$1.5M');
assert.equal(money(-5, 'USD'), '-US$5');

// Nothing without a feature behind it is offered, and the plan states the real count.
const pages = ['dashboard', 'company', 'wallets', 'reports', 'audit', 'portal'];
for (const m of OFFERED_MODULES) assert.ok(m.resources.length || pages.includes(m.id), `${m.id} has nothing behind it`);
assert.ok(MODULES.length > OFFERED_MODULES.length);
assert.ok(PLAN_MAP.PRO.features[0].includes(`${OFFERED_MODULES.length} sections and ${RESOURCES.length} lists`));
const base = { companyType: 'SPECIALTY_TRADE', size: 'MICRO', setup: 'essentials' as const, minimal: true };
for (const q of OFFERED_QUALIFIERS)
  assert.ok(resolveWorkspace({ ...base, qualifiers: [q.id] }).modules.length > resolveWorkspace(base).modules.length, `${q.id} adds nothing`);

// Every money or status list ends with the figures people look for, in at most eight columns.
for (const id of ['arInvoices', 'apBills', 'estimates', 'projects']) {
  const { columns } = RESOURCES.find(r => r.id === id)!;
  assert.ok(columns.length <= 8 && columns.at(-1) === 'status', id);
}
console.log('PASS: plain labels, money format, offered sections and list columns');
