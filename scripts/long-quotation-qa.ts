import assert from 'node:assert/strict';
import { MAX_ITEM_LINES, editableLines, normaliseLines } from '../src/lib/financial';
import { CONVERSION_RULES } from '../src/lib/conversions';
import { clientPricedLines } from '../src/lib/client-pricing';
import { validateFields } from '../src/lib/field-validation';
import { getResource } from '../src/lib/resources';
import { blankQuoteDraft, quoteDraftFromRow, sanitiseTemplatePayload, toRecordPayload } from '../src/lib/quote-studio';

const lines = (n: number) => Array.from({ length: n }, (_, i) => ({ description: `Work ${i + 1}`, detail: '', qty: 1, unit: 'item', unitPrice: 1000, total: 1000, category: 'materials' as const }));
const estimates = getResource('estimates')!;

for (const count of [80, 81, 120, 214, MAX_ITEM_LINES]) {
  const payload = toRecordPayload({ ...blankQuoteDraft(), name: 'Clinic', markup: 15, items: lines(count) });
  assert.equal(payload.items.length, count);
  assert.equal(payload.materialCost, count * 1000);
  assert.equal(payload.total, count * 1150);

  const saved = validateFields(estimates, payload);
  assert.equal(saved.errors.items, undefined);
  assert.equal(saved.clean.items.length, count);
  // Opening the quotation again and saving it must not drop anything either.
  assert.deepEqual(toRecordPayload(quoteDraftFromRow(saved.clean)).items, payload.items);
  assert.equal(editableLines(payload.items).length, count);
  assert.equal(normaliseLines(JSON.stringify(payload.items)).length, count);
  assert.equal(sanitiseTemplatePayload(payload).items.length, count);

  const client = clientPricedLines(normaliseLines(payload.items), payload.total);
  assert.equal(client.length, count);
  assert.equal(Math.round(client.reduce((sum, l) => sum + l.total, 0) * 100) / 100, payload.total);

  const job = CONVERSION_RULES.find(r => r.id === 'quote-to-job')!
    .build({ id: 'quote', number: 'EST-1', clientId: 'client', ...payload }, { today: '2026-12-24', addDays: () => '', taxRate: 0 });
  assert.equal(job.contractValue, count * 1150);
  assert.equal(job.proposedEstimateCost, count * 1000);
}

// Past the limit the save is refused with a message; it is never cut to fit.
const tooMany = toRecordPayload({ ...blankQuoteDraft(), name: 'Too long', items: lines(MAX_ITEM_LINES + 1) });
assert.equal(tooMany.items.length, MAX_ITEM_LINES + 1);
assert.equal(validateFields(estimates, tooMany).errors.items, 'Use no more than 2,000 item lines.');
assert.equal(validateFields(estimates, { ...tooMany, items: JSON.stringify(tooMany.items) }).errors.items, 'Use no more than 2,000 item lines.');
console.log('PASS: long quotations keep every line and the full total through save, reopen, template, client copy and job; too many lines are refused, not cut.');
