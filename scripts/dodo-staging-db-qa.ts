import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

async function main() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema extensions; create function extensions.gen_random_uuid() returns uuid language sql as $$select gen_random_uuid()$$;
    create table public.organizations(id uuid primary key);
    create table public.billing_invoices(id uuid primary key);`);
  await db.exec(await readFile('supabase/migrations/20261202000000_dodo_billing_staging.sql', 'utf8'));
  await db.exec(`insert into organizations values ('00000000-0000-4000-8000-000000000001');
    insert into billing_invoices values ('00000000-0000-4000-8000-000000000002');
    insert into dodo_checkout_attempts(id,organization_id,environment,plan_id,product_id,state)
    values ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001','test','STARTER','pdt_1','unknown');`);
  await assert.rejects(() => db.exec(`insert into dodo_checkout_attempts(organization_id,environment,plan_id,product_id)
    values ('00000000-0000-4000-8000-000000000001','live','STARTER','pdt_1')`));
  await db.exec(`insert into dodo_webhook_inbox(environment,event_id,event_type,payload,payload_sha256) values ('test','evt_1','payment.succeeded','{}', repeat('a',64));`);
  await assert.rejects(() => db.exec(`insert into dodo_webhook_inbox(environment,event_id,event_type,payload,payload_sha256) values ('test','evt_1','payment.succeeded','{}', repeat('a',64))`));
  await db.exec(`update dodo_checkout_attempts set state='session_open' where id='00000000-0000-4000-8000-000000000003';`);
  const args = `'00000000-0000-4000-8000-000000000003','pay_test','sub_test',600,0,'2090-01-01Z','2090-02-01Z'`;
  await assert.rejects(() => db.query(`select record_dodo_test_payment(${args.replace('600,0','601,0')})`));
  assert.equal((await db.query<any>(`select record_dodo_test_payment(${args}) as result`)).rows[0].result,'applied');
  assert.equal((await db.query<any>(`select record_dodo_test_payment(${args}) as result`)).rows[0].result,'duplicate');
  await assert.rejects(() => db.query(`select record_dodo_test_payment(${args.replace('600,0','610,10')})`));
  assert.equal((await db.query<any>('select count(*)::int as count from billing_invoices')).rows[0].count,1);
  await db.exec(`insert into dodo_payment_claims values ('test','pay_1','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000002',now())`);
  await assert.rejects(() => db.exec(`insert into dodo_payment_claims values ('test','pay_2','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000002',now())`));
  await db.exec('set role authenticated');
  await assert.rejects(() => db.exec('select * from public.dodo_webhook_inbox'));
  await db.exec('reset role');
  await db.close();
  console.log('Dodo staging database constraint and access checks passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
