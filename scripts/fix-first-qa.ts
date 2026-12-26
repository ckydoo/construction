/* The six problems from the 26 December 2026 full test: pure rules, then the
 * database rules on a disposable PostgreSQL built from every migration. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { canCreate, canWrite, ROLE_RULES } from '../src/lib/catalog';
import { sameSupplierBill } from '../src/lib/duplicate-bill';
import { fileHeaders, isShownImage } from '../src/lib/files';
import { unbilledWork } from '../src/lib/job-finance';
import { portalRow } from '../src/lib/portal';

function rules() {
  for (const mime of ['text/html', 'TEXT/HTML; charset=utf-8', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', 'application/javascript', '', null]) {
    const h = fileHeaders(mime, 'x.html');
    assert.equal(h['Content-Type'], 'application/octet-stream', String(mime)); assert.match(h['Content-Disposition'], /^attachment;/);
  }
  for (const mime of ['application/pdf', 'image/png', 'image/jpeg']) { const h = fileHeaders(mime, 'a.pdf'); assert.equal(h['Content-Type'], mime); assert.match(h['Content-Disposition'], /^inline;/); }
  assert.equal(fileHeaders('image/png', 'a"\r\nb.png')['Content-Disposition'], 'inline; filename="ab.png"');
  assert.equal(isShownImage('image/svg+xml'), false); assert.equal(isShownImage('image/png'), true);

  assert.deepEqual(Object.keys(ROLE_RULES).filter(r => canCreate(r, 'projects')).sort(), ['ADMIN', 'ESTIMATOR', 'OWNER', 'PROJECT_MANAGER', 'SITE_ENGINEER']);
  for (const r of Object.keys(ROLE_RULES)) assert.equal(canCreate(r, 'tasks'), canWrite(r, 'tasks'));

  const c = { contract: 8050, depositLeft: 0, earlierLeft: 0, otherCurrency: false };
  assert.equal(unbilledWork(c, 0), 8050); assert.equal(unbilledWork(c, 8050), 0);
  assert.equal(unbilledWork({ ...c, depositLeft: 1610 }, 0), 6440); assert.equal(unbilledWork({ ...c, earlierLeft: 9000 }, 0), 0);
  assert.equal(unbilledWork({ ...c, otherCurrency: true }, 0), 0);

  const bill = { vendorId: 'v1', vendorInvoiceNo: 'INV 77' };
  assert.equal(sameSupplierBill(bill, { vendorId: 'v1', vendorInvoiceNo: 'inv77 ' }), true); assert.equal(sameSupplierBill(bill, { vendorId: 'v2', vendorInvoiceNo: 'INV 77' }), false);
  assert.equal(sameSupplierBill({ vendorId: 'v1' }, { vendorId: 'v1' }), false);
  assert.equal('approvalActorId' in portalRow('client', 'changeOrders', { approvalActorId: 'x' }), false);
}

const OWNER = '11111111-1111-4111-8111-111111111111', ORG = '33333333-3333-4333-8333-333333333333', OTHER = '44444444-4444-4444-8444-444444444444';
async function database() {
  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp, citext, pg_trgm } });
  try {
    await db.exec(readFileSync('scripts/fixtures/supabase-stub.sql', 'utf8'));
    for (const f of readdirSync('supabase/migrations').sort()) await db.exec(`set search_path = public, extensions; ${readFileSync(`supabase/migrations/${f}`, 'utf8')}`);
    await db.exec(`insert into auth.users(id,email) values ('${OWNER}','o@example.invalid');
      insert into public.organizations(id,name,slug,config) values
       ('${ORG}','QA','qa','{"modules":["projects","finance","procurement","vendors"],"resources":["projects","clients","vendors","purchaseOrders","apBills","payments"]}'), ('${OTHER}','Other','other','{}');
      insert into public.memberships(user_id,organization_id,role) values ('${OWNER}','${ORG}','OWNER') on conflict do nothing;`);
    const allowed = async (role: string, fn: string) => (await db.query<any>('select has_function_privilege($1,$2,$3) ok', [role, fn, 'execute'])).rows[0].ok;
    for (const fn of ['public.app_mirror_client_balance(uuid,text,bigint)', 'public.app_mirror_project(uuid,text)']) {
      assert.equal(await allowed('anon', fn), false, `anon ${fn}`); assert.equal(await allowed('authenticated', fn), false, `signed in ${fn}`); assert.equal(await allowed('service_role', fn), true);
    }
    await db.exec(`select set_config('request.jwt.claim.sub','${OWNER}',false); set role authenticated;`);
    let n = 0;
    const add = (id: string, resource: string, status: string, data: any) => db.query('insert into public.records(id,organization_id,resource,number,title,status,data,created_by_id) values($1,$2,$3,$4,$5,$6,$7,auth.uid())',
      [id, ORG, resource, `${resource}-${++n}`, data.name || id, status, JSON.stringify({ ...data, status })]);
    const set = (id: string, status: string, patch: any = {}) => db.query('update public.records set status=$2, data=data||$3::jsonb where id=$1', [id, status, JSON.stringify({ ...patch, status })]);
    const twice = /already on bill/;
    await add('v1', 'vendors', 'ACTIVE', { name: 'Steel Co' }); await add('v2', 'vendors', 'ACTIVE', { name: 'Other Co' });
    await add('po', 'purchaseOrders', 'APPROVED', { name: 'Order', vendorId: 'v1' });
    await add('b1', 'apBills', 'ISSUED', { vendorId: 'v1', vendorInvoiceNo: 'INV-77', total: 100 });
    await assert.rejects(add('b2', 'apBills', 'ISSUED', { vendorId: 'v1', vendorInvoiceNo: ' inv-77', total: 100 }), twice);
    await assert.rejects(add('b2', 'apBills', 'ISSUED', { supplierName: 'steel co', vendorInvoiceNo: 'INV-77', total: 100 }), twice);
    await assert.rejects(add('b2', 'apBills', 'ISSUED', { supplierName: 'Typed', purchaseOrderId: 'po', vendorInvoiceNo: 'INV-77', total: 100 }), twice);
    // A draft may be kept, another supplier may use the same number, and bills without a number are left alone.
    await add('b3', 'apBills', 'DRAFT', { vendorId: 'v1', vendorInvoiceNo: 'INV-77', total: 100 });
    await assert.rejects(set('b3', 'ISSUED'), twice);
    await add('b4', 'apBills', 'ISSUED', { vendorId: 'v2', vendorInvoiceNo: 'INV-77', total: 100 });
    await add('b5', 'apBills', 'ISSUED', { vendorId: 'v1', total: 100 }); await add('b6', 'apBills', 'ISSUED', { vendorId: 'v1', total: 100 });
    await assert.rejects(set('b6', 'ISSUED', { vendorInvoiceNo: 'INV-77' }), twice);
    // Paying the first one still works, and once it is void or deleted the number is free.
    await set('b1', 'PAID', { amountPaid: 100 }); await set('b1', 'ISSUED', { amountPaid: 0 });
    await db.query("update public.records set deleted_at=now() where id='b1'");
    await set('b3', 'ISSUED');
    await assert.rejects(db.query("update public.records set deleted_at=null where id='b1'"), twice);
  } finally { await db.close(); }
}
(async () => { rules(); await database(); console.log('fix-first-qa: PASS'); })().catch(e => { console.error(e); process.exit(1); });
