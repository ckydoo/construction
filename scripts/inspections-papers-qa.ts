/* Council inspections on a job, and papers that run out.
 * Run: npx tsx scripts/inspections-papers-qa.ts */
import assert from 'node:assert/strict';
import { COUNCIL_PRESETS, changeCouncil, councilAlerts, councilOf, notPassedBefore, passedCount, stageState, type Council } from '../src/lib/council';
import { expiredPapers, needsRenewal, paperDateFilter, paperHeadline, paperNotice, papersOf, sortPapers, timeLeft } from '../src/lib/papers';
import { portalRow } from '../src/lib/portal';
import { RESOURCE_MAP } from '../src/lib/resources';

const today = '2027-02-10', latest = '2027-02-11';
let n = 0; const id = () => `s${++n}`;
const ok = (c: Council | null, change: any): Council => { const r = changeCouncil(c, change, latest, id); assert.ok('council' in r, JSON.stringify(r)); return r.council!; };
const no = (c: Council | null, change: any, says: RegExp) => { const r = changeCouncil(c, change, latest, id); assert.ok('error' in r && says.test(r.error), JSON.stringify(r)); };
const job = (c: Council | null, more = {}) => ({ id: 'p', name: 'House', status: 'ACTIVE', council: c && JSON.stringify(c), ...more });

// 1. A job without inspections stays quiet, and bad saved text does not break it.
assert.equal(councilOf({}), null); assert.equal(councilOf({ council: '{oops' }), null); assert.deepEqual(councilAlerts({ status: 'ACTIVE' }, today), []);
assert.deepEqual(COUNCIL_PRESETS.map(p => p.stages.length), [7, 4]);
let c = ok(null, { action: 'setup', authority: ' City of  Harare ', stages: [...COUNCIL_PRESETS[0].stages.map(name => ({ name })), { name: '  ' }] });
assert.equal(c.authority, 'City of Harare'); assert.equal(c.stages.length, 7); assert.deepEqual(councilOf(job(c)), JSON.parse(JSON.stringify(c)));
const [a, b] = c.stages.map(s => s.id);

// 2. Book, wait, fail, book again, pass.
no(c, { action: 'book', stage: a, date: '2027-02-30' }, /date/); no(c, { action: 'book', stage: 'gone', date: today }, /no longer/);
c = ok(c, { action: 'book', stage: a, date: '2027-02-11' });
assert.deepEqual(councilAlerts(job(c), today).map(x => x.kind), ['tomorrow']); assert.deepEqual(councilAlerts(job(c), '2027-02-11').map(x => x.kind), ['today']); assert.deepEqual(councilAlerts(job(c), '2027-02-13').map(x => x.kind), ['waiting']);
assert.deepEqual(councilAlerts(job(c, { status: 'CLOSED' }), '2027-02-13'), []);
no(c, { action: 'result', stage: a, result: 'FAILED', date: today }, /fixed/); no(c, { action: 'result', stage: a, result: 'PASSED', date: '2027-02-12' }, /future/); no(c, { action: 'result', stage: a, result: 'MAYBE', date: today }, /passed or failed/);
c = ok(c, { action: 'result', stage: a, result: 'FAILED', date: today, note: 'Trench too shallow' });
assert.equal(c.stages[0].fails, 1); assert.match(councilAlerts(job(c), today)[0].detail, /too shallow/);
c = ok(c, { action: 'result', stage: a, result: 'FAILED', date: today, note: 'Trench 200 mm short' }); assert.equal(c.stages[0].fails, 1, 'a correction is not a second failure');
c = ok(c, { action: 'book', stage: a, date: '2027-02-20' }); assert.equal(stageState(c.stages[0], today).kind, 'booked'); assert.ok(c.stages[0].note, 'what to fix stays until it passes');
c = ok(c, { action: 'result', stage: a, result: 'FAILED', date: today, note: 'Again' }); assert.equal(c.stages[0].fails, 2);
assert.deepEqual(notPassedBefore(c, b).map(s => s.id), [a]);
c = ok(c, { action: 'result', stage: a, result: 'PASSED', date: today }); assert.equal(passedCount(c), 1); assert.equal(c.stages[0].fails, 1, 'the corrected failure is dropped'); assert.deepEqual(notPassedBefore(c, b), []);
no(c, { action: 'book', stage: a, date: today }, /already passed/);

// 3. Changing the stages keeps results.
no(c, { action: 'setup', stages: [{ id: b, name: 'DPC' }] }, /cannot be removed/);
no(c, { action: 'setup', stages: [...c.stages, ...Array.from({ length: 20 }, (_, i) => ({ name: `Extra ${i}` }))] }, /no more than 20/);
c = ok(c, { action: 'setup', authority: 'Mutare', stages: [{ id: a, name: 'Trenches' }, { id: b, name: 'Slab' }] }); assert.deepEqual([c.stages.length, c.stages[0].result, c.stages[0].name], [2, 'PASSED', 'Trenches']);
c = ok(c, { action: 'clear', stage: a }); assert.deepEqual((changeCouncil(c, { action: 'setup', stages: [] }, latest, id) as any).council, null, 'it can be turned off again');
assert.ok(RESOURCE_MAP.projects.fields.find(f => f.key === 'council')!.readOnly, 'an ordinary job edit must not change it');
for (const kind of ['client', 'subcontractor'] as const) assert.equal(portalRow(kind, 'projects', job(c)).council, undefined);

// 4. Papers: what counts, and what no longer matters.
const firm = { id: 'f', name: 'Pipes Ltd', status: 'ACTIVE', taxClearanceExpiry: '2025-12-31', insuranceExpiry: '2027-03-01' };
const all = sortPapers([
  ...papersOf('documents', { id: 'd', name: 'PRAZ registration', type: 'Company paper', status: 'CURRENT', expiryDate: '2027-12-31', drawingNo: 'P1' }, today), ...papersOf('documents', { id: 'e', name: 'Company registration', type: 'Company paper', status: 'CURRENT' }, today),
  ...papersOf('subcontractors', firm, today), ...papersOf('certifications', { id: 't', name: 'Scaffolder', employeeId: 'w', status: 'VALID', expiryDate: today }, today, new Map([['w', 'Tendai']])),
]);
assert.deepEqual(all.map(p => [p.paper, p.holder, p.state]), [['Tax clearance', 'Pipes Ltd', 'expired'], ['Scaffolder', 'Tendai', 'soon'], ['Insurance', 'Pipes Ltd', 'soon'], ['PRAZ registration', '', 'ok'], ['Company registration', '', 'none']]);
assert.deepEqual(papersOf('documents', { id: 'x', name: 'Drawing', type: 'Drawing', status: 'CURRENT' }, today), []); assert.deepEqual(papersOf('documents', { id: 'x', name: 'Old', status: 'SUPERSEDED', expiryDate: '2026-01-01' }, today), []); assert.deepEqual(papersOf('equipment', { id: 'x', status: 'DISPOSED', insuranceExpiry: '2026-01-01' }, today), []); assert.deepEqual(papersOf('invoices', firm, today), []);
assert.equal(papersOf('certifications', { id: 'x', name: 'First aid', status: 'EXPIRED' }, today)[0].state, 'expired', 'marked by hand, without a date');
assert.equal(paperHeadline(all.filter(needsRenewal)), '1 paper has run out and 2 run out soon'); assert.equal(paperHeadline([all[1]]), '1 paper runs out within 30 days');
assert.deepEqual([0, 1, -1, 45, 323, null].map(d => timeLeft(d)), ['Runs out today', '1 day left', 'Ran out 1 day ago', '45 days left', '10 months left', 'No expiry date']);
assert.equal(expiredPapers(firm, today), 'Their tax clearance has run out'); assert.equal(expiredPapers({ ...firm, insuranceExpiry: '2026-01-01' }, today), 'Their tax clearance and insurance have run out'); assert.equal(expiredPapers({ ...firm, taxClearanceExpiry: today }, today), undefined); assert.equal(expiredPapers(null, today), undefined);

// 5. One notice a month before, a week before and after it runs out; old ones stay quiet.
const at = (expires: string) => { const p = papersOf('subcontractors', { id: 'f', name: 'Pipes Ltd', insuranceExpiry: expires }, today)[0]; return paperNotice('o', p)?.eventKey.split(':')[1] || null; };
assert.deepEqual(['2027-03-13', '2027-03-12', '2027-02-18', '2027-02-17', today, '2027-02-09', '2027-01-27', '2027-01-26'].map(at), [null, 'month', 'month', 'week', 'week', 'expired', 'expired', null]);
assert.ok(paperNotice('o', all[2])!.roles.includes('PROCUREMENT')); assert.equal(paperNotice('o', all[1])!.href, '/m/certifications');
assert.match(paperDateFilter('2027-01-27', '2027-03-12'), /and\(data->>insuranceExpiry\.gte\.2027-01-27,data->>insuranceExpiry\.lte\.2027-03-12\)/);
console.log('PASS: council stages are off until set up, book, fail and pass in order, and keep results; papers are listed soonest first with notices a month before, a week before and when they run out.');
