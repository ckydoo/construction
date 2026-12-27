/* Monthly, weekly and hourly pay: what a time sheet costs a job, and what "Add all staff" puts in the wages. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { labourCostFor } from '../src/lib/labour-cost';
import { basisOf, normalisePay, PAY_DEFAULTS, paySettingsErrors, startingBasis } from '../src/lib/pay-settings';
import { netOf, staffLines, withPayDetail } from '../src/lib/payslip';

const pay = { basis: 'HOURLY' as const, weekHours: 40, overtimeRate: 2 };
// Settings: anything unusable falls back to the figures used before the choice existed.
assert.deepEqual(normalisePay(undefined), PAY_DEFAULTS); assert.deepEqual(normalisePay({ ...pay, weekHours: 0 }), PAY_DEFAULTS); assert.deepEqual(normalisePay(pay), pay);
for (const bad of [{ basis: 'DAILY' }, { weekHours: 0 }, { weekHours: 85 }, { weekHours: NaN }, { weekHours: '40' }, { overtimeRate: 0.5 }, { overtimeRate: 6 }]) assert.ok(paySettingsErrors({ ...pay, ...bad }), JSON.stringify(bad));
// Changing the company's choice never turns a saved monthly figure into an hourly one.
assert.equal(startingBasis(null, pay), 'HOURLY'); assert.equal(startingBasis({ basicSalary: 520 }, pay), 'MONTHLY'); assert.equal(startingBasis({ payBasis: 'WEEKLY' }, pay), 'WEEKLY'); assert.equal(basisOf({ basicSalary: 520 }), 'MONTHLY');

// Labour cost: 40 normal hours and 5 overtime at double time are 50 hours' pay.
const sheet = { regularHours: 40, overtimeHours: 5 };
assert.equal(labourCostFor(sheet, { basicSalary: 3, payBasis: 'HOURLY' }, 'USD', pay), 150);
assert.equal(labourCostFor(sheet, { basicSalary: 120, payBasis: 'WEEKLY' }, 'USD', pay), 150);
assert.equal(labourCostFor(sheet, { basicSalary: 520, payBasis: 'MONTHLY' }, 'USD', pay), 150);
assert.equal(labourCostFor(sheet, { basicSalary: 3, payBasis: 'HOURLY', currency: 'ZWG' }, 'USD', pay), null);

// Wages for one week, with the time sheets of that week only, approved ones only.
const staff = [{ id: 'h', name: 'Hourly', basicSalary: 3, payBasis: 'HOURLY' }, { id: 'w', name: 'Weekly', basicSalary: 120, payBasis: 'WEEKLY' }, { id: 'm', name: 'Monthly', basicSalary: 520 }, { id: 'n', name: 'Idle', basicSalary: 4, payBasis: 'HOURLY' }];
const sheets = [
  { employeeId: 'h', weekStart: '2026-12-07', status: 'APPROVED', regularHours: 30, overtimeHours: 5 }, { employeeId: 'h', weekStart: '2026-12-07', status: 'POSTED', regularHours: 10 },
  { employeeId: 'h', weekStart: '2026-12-07', status: 'SUBMITTED', regularHours: 99 }, { employeeId: 'h', weekStart: '2026-12-14', status: 'APPROVED', regularHours: 99 },
];
const week = staffLines([], staff, 'USD', { pay, start: '2026-12-07', end: '2026-12-13', sheets });
assert.deepEqual(week.lines.map(l => [l.description, l.total, l.detail]), [['Hourly', 150, '40 hours at 3.00, 5 overtime hours at 6.00'], ['Weekly', 120, '1 week at 120.00'], ['Idle', 0, '0 hours at 4.00']]);
assert.deepEqual([week.added, week.notDue, week.noHours, week.hourly], [3, 1, 1, 2]);
// The same week is paid in one period only.
assert.equal(staffLines([], [staff[0]], 'USD', { pay, start: '2026-12-14', end: '2026-12-20', sheets }).lines[0].total, 297);
// A month holds everyone; a fortnight is two weeks' pay.
const month = staffLines([], staff, 'USD', { pay, start: '2026-12-01', end: '2026-12-31', sheets });
assert.deepEqual(month.lines.map(l => l.total), [447, 480, 520, 0]); assert.equal(month.notDue, 0);
assert.equal(staffLines([], [staff[1]], 'USD', { pay, start: '2026-12-07', end: '2026-12-20' }).lines[0].total, 240);
assert.equal(staffLines([], [staff[2]], 'USD', { pay, start: '2027-02-01', end: '2027-02-28' }).lines[0].total, 520);
// Weekly and hourly pay need the dates; monthly pay alone does not. Nobody is added twice.
assert.equal(staffLines([], staff, 'USD', { pay }).needsDates, true); assert.equal(staffLines([], [staff[2]], 'USD', { pay }).lines[0].total, 520);
assert.equal(staffLines(week.lines, staff, 'USD', { pay, start: '2026-12-07', end: '2026-12-13', sheets }).added, 0);
assert.match(withPayDetail(week.lines, n => n.toFixed(2))[0].detail!, /^40 hours at 3\.00, 5 overtime hours at 6\.00\. Deductions 0\.00, take-home pay 150\.00$/); assert.equal(netOf(week.lines[0]), 150);
// Every save path stamps the choice and reads the company's hours.
const records = readFileSync('src/lib/records.ts', 'utf8'), data = readFileSync('src/lib/labour-cost-data.ts', 'utf8');
assert.equal(records.split('await withPayBasis(').length - 1, 2); assert.match(data, /normalisePay\(\(org\?\.config/);
console.log('pay-basis-qa passed');
