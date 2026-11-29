import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
async function main(){
 const db=new PGlite();
 try{
 await db.exec(`create table public.records(id text primary key, organization_id uuid not null, resource text not null, project_id text, status text, data jsonb not null default '{}',deleted_at timestamptz);`);
 const org='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
 const insert=async(id:string,resource:string,data:any,status='DRAFT',tenant=org,project='p1')=>db.query('insert into records(id,organization_id,resource,project_id,status,data) values($1,$2,$3,$4,$5,$6)',[id,tenant,resource,project,status,JSON.stringify(data)]);
 await insert('legacy','apBills',{total:250});
 await db.exec(readFileSync('supabase/migrations/20261118000000_supplier_bill_integrity.sql','utf8'));
 assert.equal((await db.query('select * from records where id=$1',['legacy'])).rows.length,1);
 await assert.rejects(()=>db.query("update records set status='ISSUED' where id='legacy'"));
 await db.query("update records set data=data || '{\"supplierName\":\"QA supplier\"}' where id='legacy'");
 await assert.rejects(()=>insert('missing','apBills',{total:250}));
 await insert('standalone','apBills',{total:250,supplierName:'QA supplier'});
 await insert('v1','vendors',{name:'QA vendor'});
 await insert('v2','vendors',{name:'Other tenant'},'ACTIVE',other);
 await insert('po1','purchaseOrders',{vendorId:'v1'},'APPROVED');
 await insert('gr1','goodsReceipts',{vendorId:'v1',purchaseOrderId:'po1'},'RECEIVED');
 await insert('linked','apBills',{vendorId:'v1',purchaseOrderId:'po1',goodsReceiptId:'gr1',total:250,amountPaid:100},'PARTIALLY_PAID');
 await assert.rejects(()=>insert('foreign','apBills',{vendorId:'v2',total:250}));
 await assert.rejects(()=>insert('wrong-job','apBills',{vendorId:'v1',purchaseOrderId:'po1',total:250},'DRAFT',org,'p2'));
 await assert.rejects(()=>insert('paid','apBills',{supplierName:'QA',total:250,amountPaid:100},'PAID'));
 await assert.rejects(()=>insert('overpaid','apBills',{supplierName:'QA',total:250,amountPaid:300},'PARTIALLY_PAID'));
 await insert('settled','apBills',{supplierName:'QA',total:250,amountPaid:250},'PAID');
 console.log('PASS: disposable PostgreSQL supplier-bill trigger — legacy readability/remediation, standalone and linked bills, tenant/job mismatch, status/payment consistency. Not a full Supabase RLS test.');
 }finally{await db.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
