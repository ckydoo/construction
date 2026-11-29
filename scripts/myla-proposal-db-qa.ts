import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
async function main(){const db=new PGlite();try{
 await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key); create table public.organizations(id uuid primary key); insert into auth.users values('11111111-1111-4111-8111-111111111111'); insert into organizations values('22222222-2222-4222-8222-222222222222');`);
 await db.exec(readFileSync('supabase/migrations/20261121000000_myla_action_proposals.sql','utf8'));
 for(const role of ['anon','authenticated']){
  await db.exec(`set role ${role}`);
  await assert.rejects(()=>db.query('select * from public.myla_action_proposals'),/permission denied/);
  await assert.rejects(()=>db.query("update public.myla_action_proposals set state='pending'"),/permission denied/);
  await db.exec('reset role');
 }
 await db.exec(`set role service_role; insert into myla_action_proposals(id,organization_id,requester_id,operation,resource,payload,review,expires_at) values('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','create','clients','{"name":"QA"}','{}',now()+interval '10 minutes');`);
 const claim=()=>db.query("update myla_action_proposals set state='executing',approved_at=now() where id='33333333-3333-4333-8333-333333333333' and state='pending' and expires_at>now() returning id");
 const claims=await Promise.all([claim(),claim()]);assert.equal(claims.reduce((n,r)=>n+r.rows.length,0),1);
 assert.equal((await claim()).rows.length,0);
 await db.exec("update myla_action_proposals set state='unknown' where state='executing'");assert.equal((await claim()).rows.length,0);
 console.log('PASS disposable PostgreSQL: proposal table denies direct anon/authenticated reads and writes, service-only storage, atomic single claim and no unknown-outcome replay. Not production RLS acceptance.');
}finally{await db.close();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
