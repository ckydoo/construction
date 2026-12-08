import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// An isolated fixture; these checks do not contact Dodo, Paynow or production.
async function main() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table public.organizations(id uuid primary key);
    insert into public.organizations values ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');`);
  await db.exec(await readFile('scripts/fixtures/billing-rail-guard.sql','utf8'));
  const org = '00000000-0000-4000-8000-000000000001';
  const other = '00000000-0000-4000-8000-000000000002';
  const first = '00000000-0000-4000-8000-000000000011';
  const second = '00000000-0000-4000-8000-000000000012';
  const third = '00000000-0000-4000-8000-000000000013';
  const reserve = (id:string, o:string, rail:string) => db.query('select public.billing_fixture_reserve_rail($1,$2,$3)',[id,o,rail]);
  const transition = (id:string, version:number, from:string, to:string) => db.query<any>('select public.billing_fixture_transition_rail($1,$2,$3,$4) as v',[id,version,from,to]);
  // Competing requests against the same database: exactly one reservation wins.
  const race = await Promise.allSettled([reserve(first,org,'dodo'),reserve(second,org,'paynow')]);
  assert.equal(race.filter(r => r.status === 'fulfilled').length,1);
  assert.equal(race[0].status,'fulfilled');
  assert.equal(race[1].status,'rejected');
  // The same rail must not start another checkout either.
  await assert.rejects(() => reserve(second,org,'paynow'));
  await assert.rejects(() => reserve(second,org,'dodo'));
  await reserve(third,other,'paynow'); // organization isolation
  assert.equal((await transition(first,0,'initiating','unknown')).rows[0].v,1);
  await assert.rejects(() => reserve(second,org,'paynow')); // timeout is not release
  await assert.rejects(() => transition(first,0,'initiating','resolved')); // stale worker
  assert.equal((await transition(first,1,'unknown','mandate_active')).rows[0].v,2);
  await assert.rejects(() => transition(first,2,'mandate_active','resolved')); // must cancel/reconcile
  assert.equal((await transition(first,2,'mandate_active','cancelling')).rows[0].v,3);
  await assert.rejects(() => reserve(second,org,'paynow')); // cancellation pending
  assert.equal((await transition(first,3,'cancelling','resolved')).rows[0].v,4);
  await reserve(second,org,'paynow'); // only after trusted reconciliation
  await assert.rejects(() => transition(first,4,'resolved','initiating'));
  // A rolled-back reservation does not survive a failed transaction.
  const fourth = '00000000-0000-4000-8000-000000000014';
  await db.exec('begin');
  await transition(second,0,'initiating','resolved');
  await reserve(fourth,org,'dodo');
  await db.exec('rollback');
  await assert.rejects(() => reserve(fourth,org,'dodo'));
  await db.exec('set role authenticated');
  await assert.rejects(() => reserve('00000000-0000-4000-8000-000000000014',other,'dodo'));
  await assert.rejects(() => db.query('select * from public.billing_rail_guard_fixture'));
  await db.exec('reset role');
  await db.close();
  console.log('Local billing rail guard fixture checks passed');
}
main().catch(error => { console.error(error); process.exitCode=1; });
