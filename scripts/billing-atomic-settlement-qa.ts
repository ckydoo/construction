import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

async function main() {
 const db=new PGlite();
 await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
 create table organizations(id uuid primary key);
 create table billing_subscriptions(organization_id uuid primary key references organizations(id),status text,gateway text,plan_id text,
   trial_ends_at timestamptz,current_period_start timestamptz,current_period_end timestamptz,grace_until timestamptz,switch_deadline timestamptz,
   cancelled_at timestamptz,last_payment_at timestamptz,metadata jsonb default '{}',dpo_last_reference text,dpo_last_transaction_token text,
   dpo_customer_email text,dpo_subscription_token text,dpo_customer_token text,dpo_tokenised_at timestamptz,paynow_last_reference text);
 create table billing_invoices(id uuid primary key,organization_id uuid references organizations(id),reference text,gateway text,status text,currency text,amount_usd numeric,
   period_start timestamptz,period_end timestamptz,metadata jsonb default '{}',paid_at timestamptz,raw_status text,gateway_reference text);
 create table billing_plan_changes(id uuid primary key,organization_id uuid,adjustment_invoice_id uuid,status text,applied_at timestamptz);
 insert into organizations values ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
 insert into billing_subscriptions(organization_id,status,gateway,plan_id,trial_ends_at)
 values ('00000000-0000-4000-8000-000000000001','trialing','paynow','STARTER','2090-01-01Z'),('00000000-0000-4000-8000-000000000002','active','paynow','STARTER',null);
 insert into billing_invoices values ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001','ref-1','paynow','pending','USD',6,'2090-01-01Z','2090-02-01Z','{"prepayAfterTrial":true}',null,null,null);`);
 await db.exec(await readFile('supabase/migrations/20261203000000_billing_atomic_settlement.sql','utf8'));
 const org='00000000-0000-4000-8000-000000000001', invoice='00000000-0000-4000-8000-000000000011';
 const settle=async(o:string=org,i:string=invoice,provider:string='paynow',reference:string|null='pn-1')=>{
   const x=(await db.query<any>('select reference,amount_usd,period_start,period_end from billing_invoices where id=$1',[i])).rows[0];
   return db.query<any>('select public.settle_verified_billing_invoice($1,$2,$3,$4,$5,$6,$7,$8,null,null,null,null,null,null) as result',[o,i,provider,x.reference,x.amount_usd,x.period_start,x.period_end,reference]);
 };
 await assert.rejects(()=>settle('00000000-0000-4000-8000-000000000002'));
 await assert.rejects(()=>settle(org,invoice,'dpo'));
 await db.exec('begin'); assert.equal((await settle()).rows[0].result,'applied'); await db.exec('rollback');
 assert.equal((await db.query<any>('select status from billing_invoices where id=$1',[invoice])).rows[0].status,'pending');
 assert.equal((await db.query<any>('select count(*)::int n from billing_settlement_claims')).rows[0].n,0);
 const concurrent=await Promise.all([settle(),settle()]);
 assert.deepEqual(concurrent.map(r=>r.rows[0].result).sort(),['applied','duplicate']);
 assert.equal((await settle()).rows[0].result,'duplicate');
 await assert.rejects(()=>settle(org,invoice,'paynow','pn-other'));
 const sub=(await db.query<any>('select status,current_period_start,current_period_end,metadata from billing_subscriptions where organization_id=$1',[org])).rows[0];
 assert.equal(sub.status,'trialing');assert.equal(new Date(sub.current_period_start).toISOString(),'2090-01-01T00:00:00.000Z');assert.ok(sub.metadata.prepaidThrough);
 // Distinct invoice in the same period must not be applied even on another rail.
 await db.exec(`insert into billing_invoices values ('00000000-0000-4000-8000-000000000012','${org}','ref-2','dpo','pending','USD',6,'2090-01-15Z','2090-02-15Z','{}',null,null,null);`);
 await assert.rejects(()=>settle(org,'00000000-0000-4000-8000-000000000012','dpo','dpo-1'));
 assert.equal((await db.query<any>("select status from billing_invoices where reference='ref-2'")).rows[0].status,'pending');
 // A previously-paid invoice without an atomic claim is explicitly held for review.
 await db.exec(`insert into billing_invoices values ('00000000-0000-4000-8000-000000000013','${org}','legacy','paynow','paid','USD',6,'2090-03-01Z','2090-04-01Z','{}',now(),null,'old');`);
 await assert.rejects(()=>settle(org,'00000000-0000-4000-8000-000000000013'));
 // Plan change mismatch rolls back the invoice and claim together.
 await db.exec(`insert into billing_invoices values ('00000000-0000-4000-8000-000000000014','${org}','adjust','paynow','pending','USD',6,'2090-01-01Z','2090-02-01Z','{"invoiceKind":"plan_adjustment","planChange":{"id":"00000000-0000-4000-8000-000000000099"}}',null,null,null);`);
 await assert.rejects(()=>settle(org,'00000000-0000-4000-8000-000000000014'));
 assert.equal((await db.query<any>("select status from billing_invoices where reference='adjust'")).rows[0].status,'pending');
 // A verified snapshot must still match the locked invoice.
 await assert.rejects(()=>db.query(`select public.settle_verified_billing_invoice($1,$2,'paynow','wrong',6,'2090-01-01Z','2090-02-01Z','pn',null,null,null,null,null,null)`,[org,invoice]));
 // A real plan adjustment is recorded atomically without replacing the paid period.
 await db.exec(`insert into billing_plan_changes values ('00000000-0000-4000-8000-000000000099','${org}','00000000-0000-4000-8000-000000000014','payment_pending',null);`);
 assert.equal((await settle(org,'00000000-0000-4000-8000-000000000014','paynow','adjust-1')).rows[0].result,'applied');
 assert.equal((await db.query<any>("select status from billing_plan_changes where id='00000000-0000-4000-8000-000000000099'")).rows[0].status,'applied');
 assert.equal((await db.query<any>('select status from billing_subscriptions where organization_id=$1',[org])).rows[0].status,'trialing');
 // DPO wallet details and invoice state commit together in the same transaction.
 const org2='00000000-0000-4000-8000-000000000002', inv2='00000000-0000-4000-8000-000000000015';
 await db.exec(`insert into billing_invoices values ('${inv2}','${org2}','dpo-ref','dpo','pending','USD',6,'2090-02-01Z','2090-03-01Z','{"dpo":{"email":"billing@example.test"}}',null,null,null);`);
 const dpo=await db.query<any>(`select public.settle_verified_billing_invoice($1,$2,'dpo','dpo-ref',6,'2090-02-01Z','2090-03-01Z','token-1','token-1','wallet-sub','wallet-customer',null,'Paid',null) as result`,[org2,inv2]);
 assert.equal(dpo.rows[0].result,'applied');
 const wallet=(await db.query<any>('select dpo_subscription_token,dpo_customer_token,dpo_customer_email from billing_subscriptions where organization_id=$1',[org2])).rows[0];
 assert.equal(wallet.dpo_subscription_token,'wallet-sub');assert.equal(wallet.dpo_customer_token,'wallet-customer');assert.equal(wallet.dpo_customer_email,'billing@example.test');
 await db.exec('set role authenticated');await assert.rejects(()=>settle());await assert.rejects(()=>db.query('select * from billing_settlement_claims'));await db.exec('reset role');
 await db.close(); console.log('Atomic billing settlement transaction checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
