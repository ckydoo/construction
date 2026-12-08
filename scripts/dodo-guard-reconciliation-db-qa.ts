import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';
async function main(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create table organizations(id uuid primary key);
 create table billing_subscriptions(organization_id uuid primary key,gateway text,status text,current_period_end timestamptz,cancelled_at timestamptz,metadata jsonb default '{}');
 create table billing_checkout_guards(id uuid primary key,organization_id uuid,invoice_id uuid,gateway text,state text,resolution text,version integer default 0,updated_at timestamptz);
 create table dodo_checkout_attempts(id uuid primary key,organization_id uuid,environment text,subscription_id text,state text,provider_status text,updated_at timestamptz);
 create table billing_invoices(id uuid primary key,status text);
 create table dodo_billing_periods(attempt_id uuid,invoice_id uuid);
 create table dodo_payment_claims(environment text,attempt_id uuid,payment_id text);
 insert into organizations values ('00000000-0000-4000-8000-000000000001');
 insert into billing_subscriptions(organization_id,gateway,status,current_period_end) values ('00000000-0000-4000-8000-000000000001','dodo','active',now()+interval '1 day');
 insert into billing_checkout_guards(id,organization_id,invoice_id,gateway,state) values ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000004','dodo','open');
 insert into dodo_checkout_attempts(id,organization_id,environment,subscription_id,state) values ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001','live','sub_1','active');
 insert into billing_invoices values ('00000000-0000-4000-8000-000000000004','paid');
 insert into dodo_billing_periods values ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004');
 insert into dodo_payment_claims values ('live','00000000-0000-4000-8000-000000000003','pay_1');`);
 await db.exec(await readFile('supabase/migrations/20261207000000_dodo_guard_reconciliation.sql','utf8'));
 const o='00000000-0000-4000-8000-000000000001',g='00000000-0000-4000-8000-000000000002',a='00000000-0000-4000-8000-000000000003';
 await db.query('update dodo_checkout_attempts set checkout_guard_id=$1 where id=$2',[g,a]);
 const resolve=(ids:string[]=['pay_1'],status='cancelled')=>db.query<any>('select public.resolve_verified_dodo_guard($1,$2,$3,$4,$5,$6) as r',[o,g,a,'sub_1',status,ids]);
 await assert.rejects(()=>resolve()); // paid access still active
 await db.exec("update billing_subscriptions set current_period_end=now()-interval '1 day'");
 await assert.rejects(()=>resolve([]));await assert.rejects(()=>resolve(['pay_1','pay_1']));await assert.rejects(()=>resolve(['pay_1'],'active'));
 await db.exec("update billing_invoices set status='pending'");await assert.rejects(()=>resolve());
 await db.exec("update billing_invoices set status='paid'");
 await db.exec('begin');assert.equal((await resolve()).rows[0].r,'resolved');await db.exec('rollback');
 assert.equal((await db.query<any>('select state from billing_checkout_guards')).rows[0].state,'open');
 assert.equal((await resolve()).rows[0].r,'resolved');assert.equal((await resolve()).rows[0].r,'duplicate');
 assert.equal((await db.query<any>('select status from billing_subscriptions')).rows[0].status,'cancelled');
 await db.exec('set role authenticated');await assert.rejects(()=>resolve());await db.exec('reset role');await db.close();
 console.log('Dodo guard reconciliation transaction checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
