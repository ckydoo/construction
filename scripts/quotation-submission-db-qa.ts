import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { recordInvariantErrors } from '../src/lib/record-invariants';
async function main() {
 const db = new PGlite();
 try {
  await db.exec(`create table records(id text primary key, resource text, status text, data jsonb, deleted_at timestamptz);`);
  await db.exec(`insert into records values('legacy','estimates','SUBMITTED','{}',null);`);
  await db.exec(readFileSync('supabase/migrations/20261120000000_quotation_submission_integrity.sql','utf8'));
  const insert = (id:string,status:string,data:any) => db.query('insert into records(id,resource,status,data) values($1,$2,$3,$4)',[id,'estimates',status,JSON.stringify(data)]);
  assert.equal((await db.query("select status from records where id='legacy'")).rows.length,1);
  await assert.rejects(()=>db.exec("update records set data=data || '{\"scope\":\"Repair\"}' where id='legacy'"),/quotation date/);
  await db.exec("update records set status='DRAFT' where id='legacy'");
  await insert('draft','DRAFT',{scope:'Repair',total:200});
  await assert.rejects(()=>db.exec("update records set status='SUBMITTED' where id='draft'"),/quotation date/);
  assert.equal((await db.query<{status:string}>("select status from records where id='draft'")).rows[0].status,'DRAFT');
  const good = {submittedDate:'2026-11-29',validUntil:'2026-12-13',scope:'Roof repair',total:200,submissionReviewed:true};
  const bad = [{submittedDate:''},{submittedDate:'2026-02-30'},{validUntil:''},{validUntil:'2026-11-28'},{noExpiry:true},{submissionReviewed:false},{submissionReviewed:'true'},{scope:' '},{total:null},{total:-1},{total:'NaN'},{total:'Infinity'}];
  for (const status of ['SUBMITTED','AWARDED']) {
   for (const [i,patch] of bad.entries()) {
    const data={...good,...patch,status};
    assert.ok(Object.keys(recordInvariantErrors('estimates',data)).length,JSON.stringify(patch));
    await assert.rejects(()=>insert(`${status}-${i}`,status,data));
   }
   await insert(status,status,{...good,status});
   await insert(status+'-no-expiry',status,{...good,status,noExpiry:true,validUntil:null});
  }
  await assert.rejects(()=>insert('mismatch','DRAFT',{...good,status:'SUBMITTED'}),/status must match/);
  await db.query("update records set data=$1,status='SUBMITTED' where id='draft'",[JSON.stringify(good)]);
  const saved=await db.query<{data:any;status:string}>("select data,status from records where id='draft'");
  assert.equal(saved.rows[0].status,'SUBMITTED');assert.equal(saved.rows[0].data.total,200);
  await assert.rejects(()=>db.exec("update records set data=data - 'validUntil' where id='draft'"),/validity date/);
  assert.equal((await db.query<{data:any}>("select data from records where id='draft'")).rows[0].data.validUntil,'2026-12-13');
  await db.exec("update records set data=data || '{\"scope\":\"Reviewed repair\"}' where id='draft'");
  console.log('PASS: actual disposable PostgreSQL trigger — direct status update, persisted reload, rollback after rejection, legacy repair, validity/review/amount parity, status mismatch and no-expiry. Not Supabase RLS or authenticated API evidence.');
 } finally { await db.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
