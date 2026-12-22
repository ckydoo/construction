/* Checks the rules and wording for emailing quotations and invoices. No server, database or email. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EMAILABLE, defaultDocumentEmail, emailState, renderDocumentEmail, validEmail } from '../src/lib/document-email';
import { RESOURCE_MAP } from '../src/lib/resources';
import { workflowAllowedTargets } from '../src/lib/workflow';
import { userMessage } from '../src/lib/user-message';

for (const ok of ['a@b.co', ' jane.doe+site@example.co.zw ']) assert.equal(validEmail(ok), ok.trim());
for (const bad of ['', 'jane', 'a@b', 'a@b.c', 'a@b.co,c@d.co', 'a@b.co; c@d.co', 'Jane <a@b.co>', 'a@b.co\nBcc: x@y.co', 'a b@c.co', null]) assert.equal(validEmail(bad), null, String(bad));

// Every status is a real one, and nothing cancelled or lost can be sent.
for (const [resource, rule] of Object.entries(EMAILABLE)) {
  const real = RESOURCE_MAP[resource].statusOptions!;
  for (const s of [...rule.ready, ...rule.draft, rule.sentStatus]) assert.ok(real.includes(s), `${resource} ${s}`);
  for (const s of ['VOID', 'LOST', 'ARCHIVED']) assert.equal(emailState(resource, s), 'no');
}
assert.ok(workflowAllowedTargets('arInvoices', 'DRAFT')!.includes('ISSUED'));
assert.equal(emailState('estimates', 'DRAFT'), 'draft'); assert.equal(emailState('arInvoices', 'OVERDUE'), 'ready'); assert.equal(emailState('apBills', 'ISSUED'), 'no');

const base = { documentNo: 'EST-0001', total: 1200, balance: 700, currency: 'USD', companyName: 'Moyo Builders', clientName: 'Ncube Homes' };
const quote = defaultDocumentEmail({ ...base, resource: 'estimates', row: { name: 'New roof', validUntil: '2027-01-15' } });
assert.equal(quote.subject, 'Quotation EST-0001 from Moyo Builders'); assert.match(quote.message, /1,200/); assert.match(quote.message, /valid until/);
const invoice = defaultDocumentEmail({ ...base, resource: 'arInvoices', row: { status: 'PARTIALLY_PAID', dueDate: '2027-01-15' } });
assert.match(invoice.message, /amount due is .*700/); assert.doesNotMatch(invoice.message, /1,200/);
assert.match(defaultDocumentEmail({ ...base, resource: 'arInvoices', row: { status: 'PAID' } }).message, /fully paid/);

const mail = renderDocumentEmail({ companyName: '<b>Moyo</b>', message: 'Hi <script>x</script>\nLine two', filename: 'a.pdf', canReply: true });
assert.ok(!mail.html.includes('<script>') && !mail.html.includes('<b>Moyo') && mail.html.includes('<br>Line two')); assert.match(mail.text, /Line two/);

// Every error the person can see is worded so the app shows it, not a generic message.
const route = readFileSync('src/app/api/[org]/records/[resource]/[id]/send/route.ts', 'utf8');
const messages = [...route.matchAll(/fail\('([^']{15,})'/g)].map(m => m[1]).filter(m => m !== 'Record not found');
assert.ok(messages.length >= 8); for (const m of messages) assert.equal(userMessage(m), m);
console.log('document-email-qa: all checks passed');
