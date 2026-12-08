import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
async function main(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create table organizations(id uuid primary key);
 create table billing_subscriptions(organization_id uuid primary key,dpo_subscription_token text);
 create table billing_invoices(id uuid primary key,organization_id uuid,gateway text,status text,currency text,period_start timestamptz,period_end timestamptz,hosted_url text,poll_url text,gateway_reference text,metadata jsonb default '{}');
 create table dodo_checkout_attempts(id uuid primary key,organization_id uuid,environment text,state text);
 insert into organizations values ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
 insert into billing_subscriptions values ('00000000-0000-4000-8000-000000000001',null),('00000000-0000-4000-8000-000000000002',null);
 insert into billing_invoices(id,organization_id,gateway,status,currency,period_start,period_end) values
 ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001','paynow','pending','USD','2090-01-01Z','2090-02-01Z'),
 ('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000001','dodo','pending','USD','2090-01-01Z','2090-02-01Z'),
 ('00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000002','paynow','pending','USD','2090-01-01Z','2090-02-01Z');`);
 await db.exec(await readFile('supabase/migrations/20261205000000_billing_checkout_guard.sql','utf8'));
 const o='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002',pn='00000000-0000-4000-8000-000000000011',dd='00000000-0000-4000-8000-000000000012',opn='00000000-0000-4000-8000-000000000013';
 const id='00000000-0000-4000-8000-000000000021',id2='00000000-0000-4000-8000-000000000022',id3='00000000-0000-4000-8000-000000000023';
 const reserve=(guard:string,org:string,inv:string,gateway:string)=>db.query('select public.reserve_billing_checkout($1,$2,$3,$4)',[guard,org,inv,gateway]);
 const mark=(guard:string,state:string)=>db.query<any>('select public.mark_billing_checkout($1,0,$2) as v',[guard,state]);
 await assert.rejects(()=>reserve(id,o,opn,'paynow'));
 await db.exec(`update billing_invoices set status='cancelled',hosted_url='https://old.example' where id='${pn}';`);
 await assert.rejects(()=>reserve(id,o,dd,'dodo')); // cancelled is not provider revocation
 await db.exec(`update billing_invoices set status='pending',hosted_url=null where id='${pn}';update billing_subscriptions set dpo_subscription_token='existing' where organization_id='${o}';`);
 await assert.rejects(()=>reserve(id,o,pn,'paynow'));
 await db.exec(`update billing_subscriptions set dpo_subscription_token=null where organization_id='${o}';
 insert into dodo_checkout_attempts values ('00000000-0000-4000-8000-000000000031','${o}','live','active');`);
 await assert.rejects(()=>reserve(id,o,pn,'paynow'));
 await db.exec(`delete from dodo_checkout_attempts;`);
 const race=await Promise.allSettled([reserve(id,o,pn,'paynow'),reserve(id2,o,dd,'dodo')]);
 assert.equal(race.filter(x=>x.status==='fulfilled').length,1);assert.equal(race[0].status,'fulfilled');
 assert.equal((await mark(id,'unknown')).rows[0].v,1);await assert.rejects(()=>mark(id,'open'));
 await assert.rejects(()=>reserve(id2,o,dd,'dodo'));await reserve(id3,other,opn,'paynow');
 await db.exec('set role authenticated');await assert.rejects(()=>reserve('00000000-0000-4000-8000-000000000024',other,opn,'paynow'));await assert.rejects(()=>db.query('select * from billing_checkout_guards'));await db.exec('reset role');
 await db.close();console.log('Billing checkout guard transaction checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1});
