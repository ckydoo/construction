import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
const [A,B,ORG,OTHER]=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444'];
async function main(){const db=new PGlite();try{
 await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; grant usage on schema auth to authenticated;
  create table auth.users(id uuid primary key); create table public.organizations(id uuid primary key); create table public.members(u uuid,o uuid,active boolean);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
  create function public.app_role(p_org uuid) returns text language sql stable security definer as $$ select 'OWNER' from public.members where u=auth.uid() and o=p_org and active $$;
  insert into auth.users values('${A}'),('${B}'); insert into public.organizations values('${ORG}'),('${OTHER}'); insert into public.members values('${A}','${ORG}',true),('${B}','${ORG}',true);`);
 await db.exec(readFileSync('supabase/migrations/20261121000000_myla_action_proposals.sql','utf8'));
 await db.exec(readFileSync('supabase/migrations/20261226000000_myla_chats.sql','utf8'));
 const as=async(uid:string,role='authenticated')=>{await db.exec(`reset role; select set_config('test.uid','${uid}',false); set role ${role}`);};
 const count=async(t:string)=>(await db.query<any>(`select count(*)::int n from public.${t}`)).rows[0].n;
 await as(A);
 const chat=(await db.query<any>(`insert into public.myla_chats(organization_id,user_id,title) values('${ORG}','${A}','Overdue') returning id`)).rows[0].id;
 await db.exec(`insert into public.myla_chat_turns(chat_id,question,reply) values('${chat}','Which invoices are overdue?','{"recordIds":[]}')`);
 assert.equal(await count('myla_chats'),1);assert.equal(await count('myla_chat_turns'),1);
 await assert.rejects(()=>db.exec(`insert into public.myla_chats(organization_id,user_id,title) values('${ORG}','${B}','x')`),/row-level security/);
 await assert.rejects(()=>db.exec(`insert into public.myla_chats(organization_id,user_id,title) values('${OTHER}','${A}','x')`),/row-level security/);
 await assert.rejects(()=>db.exec(`update public.myla_chats set user_id='${B}'`),/permission denied/);
 await assert.rejects(()=>db.exec(`update public.myla_chat_turns set reply='{}'`),/permission denied/);
 // A colleague in the same company, even an owner, sees and changes nothing.
 await as(B);assert.equal(await count('myla_chats'),0);assert.equal(await count('myla_chat_turns'),0);
 await assert.rejects(()=>db.exec(`insert into public.myla_chat_turns(chat_id,question,reply) values('${chat}','x','{}')`),/row-level security/);
 await db.exec(`update public.myla_chats set title='taken'; delete from public.myla_chats`);
 await as('','anon');await assert.rejects(()=>count('myla_chats'),/permission denied/);
 await db.exec(`reset role; update public.members set active=false where u='${A}'`);
 await as(A);assert.equal(await count('myla_chats'),0);assert.equal(await count('myla_chat_turns'),0);
 await db.exec(`reset role; update public.members set active=true`);
 await as(A);assert.equal((await db.query<any>('select title from public.myla_chats')).rows[0].title,'Overdue');
 await db.exec('delete from public.myla_chats');await db.exec('reset role');assert.equal(await count('myla_chat_turns'),0);
 console.log('PASS disposable PostgreSQL: chats are private to their author, closed to colleagues, other companies, signed-out visitors and former or inactive members; answers cannot be rewritten; deleting a chat deletes its questions.');
}finally{await db.close();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
