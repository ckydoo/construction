import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mobileSummaryColumns} from '../src/lib/mobile-record-summary';
assert.deepEqual(mobileSummaryColumns('apBills',['number','name','supplierName','dueDate','total','outstanding','status'],'name'),['outstanding','total','dueDate','supplierName']);
assert.deepEqual(mobileSummaryColumns('tasks',['name','status','projectId','plannedEnd','progress'],'name'),['plannedEnd','projectId','progress']);
assert.ok(!mobileSummaryColumns('arInvoices',['name','total'],'name').includes('amountPaid'));
assert.deepEqual(mobileSummaryColumns('unknown',['name','status','number','date'],'name'),['date']);
const css=readFileSync('src/app/globals.css','utf8');
for(const selector of [':has(', '[class*="footer"]', '> div.relative > div:last-child'])assert.ok(!css.includes(selector));
assert.match(css,/--mobile-accent: #F58712/);
assert.match(readFileSync('src/components/MobileDesign.tsx','utf8'),/Logo variant="lockup" light/);
console.log('PASS: resource-specific visible-column summaries, real MYLA logo use, brand tokens and semantic mobile selectors.');

assert.match(css,/--mobile-radius: 8px;/);
assert.match(css,/--mobile-control-radius: 6px;/);
assert.match(css,/:is\(\.card, \.panel\)/);
const dashboard=readFileSync('src/app/[org]/dashboard/page.tsx','utf8');
assert.match(dashboard,/MobileActionTile key={item.id}/);
console.log('PASS: dashboard action tiles and shared 8px surface / 6px control radii.');
