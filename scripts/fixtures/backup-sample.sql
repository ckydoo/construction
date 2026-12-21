-- Made-up data for scripts/backup/self-test.sh.
insert into auth.users (id, email, encrypted_password, email_confirmed_at) values
  ('00000000-0000-4000-8000-00000000000a', 'a@example.invalid', 'not-a-real-hash-a', now()),
  ('00000000-0000-4000-8000-00000000000b', 'b@example.invalid', 'not-a-real-hash-b', null);
insert into public.organizations (id, name, slug, config, created_by_id) values
  ('00000000-0000-4000-8000-0000000000c1', E'Sample Builders “Pvt” | Ltd\nZimbabwe – ñ', 'sample-builders',
   '{"modules":["projects","finance","crm"],"resources":["clients","arInvoices","payments"]}', '00000000-0000-4000-8000-00000000000a');
insert into public.memberships (user_id, organization_id, role) values
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'OWNER')
  on conflict do nothing;
insert into public.records (id, organization_id, resource, number, status, data)
select r.id, '00000000-0000-4000-8000-0000000000c1', r.resource, r.number, r.status, r.data::jsonb
from (values
  ('r-client', 'clients', 'CLI-0001', 'ACTIVE', '{"name":"Sample client"}'),
  ('r-invoice', 'arInvoices', 'INV-0001', 'ISSUED',
   '{"clientId":"r-client","invoiceDate":"2026-11-20","dueDate":"2026-12-20","currency":"USD","amount":100,"vatAmount":15.5,"total":115.5,"amountPaid":0,"status":"ISSUED","items":[{"description":"Bricks","qty":2.5,"unitPrice":40,"total":100}]}'),
  ('r-receipt', 'payments', 'PYM-0001', 'CLEARED',
   '{"clientId":"r-client","currency":"USD","amount":50,"direction":"RECEIPT","paymentDate":"2026-12-01","status":"CLEARED"}')
) r(id, resource, number, status, data);
select public.draft_allocate_receipt_v2('00000000-0000-4000-8000-0000000000c1', 'r-receipt',
  '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-00000000000a',
  '[{"invoiceId":"r-invoice","amountMinor":"5000"}]', false);
