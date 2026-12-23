/* Deliveries -> stock and orders, supplier payments -> bills, on a disposable
 * PostgreSQL built from every migration, as signed-in people under the real rules. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

const OWNER = '11111111-1111-4111-8111-111111111111', BUYER = '22222222-2222-4222-8222-222222222222', ACCOUNTS = '55555555-5555-4555-8555-555555555555';
const ORG = '33333333-3333-4333-8333-333333333333', OTHER = '44444444-4444-4444-8444-444444444444';

async function main() {
  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp, citext, pg_trgm } });
  try {
    await db.exec(readFileSync('scripts/fixtures/supabase-stub.sql', 'utf8'));
    for (const f of readdirSync('supabase/migrations').sort())
      await db.exec(`set search_path = public, extensions; ${readFileSync(`supabase/migrations/${f}`, 'utf8')}`);
    await db.exec(`insert into auth.users(id,email) values ('${OWNER}','o@example.invalid'),('${BUYER}','b@example.invalid'),('${ACCOUNTS}','a@example.invalid');
      insert into public.organizations(id,name,slug,config) values
       ('${ORG}','QA','qa','{"modules":["projects","finance","procurement","inventory","equipment","vendors"],"resources":["projects","vendors","purchaseOrders","goodsReceipts","inventory","apBills","payments"]}'),
       ('${OTHER}','Other','other','{}');
      insert into public.memberships(user_id,organization_id,role) values ('${OWNER}','${ORG}','OWNER'),('${BUYER}','${ORG}','PROCUREMENT'),('${ACCOUNTS}','${ORG}','ACCOUNTANT') on conflict do nothing;`);
    const as = (uid: string) => db.exec(`reset role; select set_config('request.jwt.claim.sub','${uid}',false); set role authenticated;`);
    const root = () => db.exec('reset role');
    let n = 0;
    const add = async (id: string, resource: string, status: string, data: any, org = ORG, project: string | null = 'job') => {
      await db.query('insert into public.records(id,organization_id,resource,number,title,status,project_id,data,created_by_id) values($1,$2,$3,$4,$5,$6,$7,$8,auth.uid())',
        [id, org, resource, `${resource.slice(0, 3)}-${++n}`, data.name || id, status, project, JSON.stringify({ ...data, status })]);
    };
    const set = (id: string, status: string, patch: any = {}) =>
      db.query('update public.records set status=$2, data=data||$3::jsonb where id=$1 returning id', [id, status, JSON.stringify({ ...patch, status })])
        .then(r => assert.equal(r.rows.length, 1, `${id} was not updated`));
    const del = (id: string, on = true) => db.query(`update public.records set deleted_at=${on ? 'now()' : 'null'} where id=$1`, [id]);
    const get = async (id: string) => { await root(); const r = (await db.query<any>('select status,data from public.records where id=$1', [id])).rows[0]; assert.equal(r.status, r.data.status); return { status: r.status, ...r.data }; };
    const effects = async () => { await root(); return (await db.query<any>('select count(*)::int c from public.record_effects')).rows[0].c; };

    await add('job', 'projects', 'ACTIVE', { name: 'Job' }, ORG, null);
    await add('v1', 'vendors', 'ACTIVE', { name: 'Supplier' }, ORG, null); await add('v2', 'vendors', 'ACTIVE', { name: 'Other supplier' }, ORG, null);
    await add('cement', 'inventory', 'LOW', { name: 'Cement', unit: 'bag', quantityOnHand: 10, reorderLevel: 20, unitCost: 12 }, ORG, null);
    await add('steel', 'inventory', 'OUT_OF_STOCK', { name: 'Steel', quantityOnHand: null }, ORG, null);
    await add('foreign', 'inventory', 'IN_STOCK', { name: 'Not ours', quantityOnHand: 5 }, OTHER, null);
    const line = (description: string, qty: number, stockItemId?: string) => ({ description, detail: '', qty, unitPrice: 0, total: 0, ...(stockItemId ? { stockItemId } : {}) });
    await add('po', 'purchaseOrders', 'APPROVED', { name: 'Order', vendorId: 'v1', items: [line('Cement  32.5', 100), line('Steel', 5)] });
    const stock = async (id: string) => (await get(id)).quantityOnHand;

    // A buyer records part of the order. The buyer's own login does it all.
    await as(BUYER);
    await add('d1', 'goodsReceipts', 'RECEIVED', { name: 'First', purchaseOrderId: 'po', items: [line('cement 32.5', 60, 'cement')] });
    assert.deepEqual([await stock('cement'), (await get('cement')).stockValue, (await get('cement')).status], [70, 840, 'IN_STOCK']);
    assert.equal((await get('po')).status, 'PARTIALLY_RECEIVED');
    // Saving again, or moving on to accepted, counts nothing twice.
    await as(BUYER); await set('d1', 'ACCEPTED', { name: 'Renamed' }); await as(BUYER); await set('d1', 'ACCEPTED');
    assert.equal(await stock('cement'), 70);
    // A corrected quantity posts only the difference; a changed item moves it.
    await as(BUYER); await set('d1', 'ACCEPTED', { items: [line('Cement 32.5', 50, 'cement')] });
    assert.equal(await stock('cement'), 60);
    await as(BUYER); await set('d1', 'ACCEPTED', { items: [line('Cement 32.5', 50, 'steel')] });
    assert.deepEqual([await stock('cement'), await stock('steel')], [10, 50]);
    await as(BUYER); await set('d1', 'ACCEPTED', { items: [line('Cement 32.5', 25, 'cement'), line('Cement 32.5', 25, 'cement')] });
    assert.deepEqual([await stock('cement'), await stock('steel'), (await get('steel')).status], [60, 0, 'OUT_OF_STOCK']);
    // The rest arrives, then is disputed, accepted, deleted and restored.
    await as(BUYER); await add('d2', 'goodsReceipts', 'DRAFT', { name: 'Second', purchaseOrderId: 'po', items: [line('Cement 32.5', 50, 'cement'), line('Steel', 5, 'steel')] });
    assert.deepEqual([await stock('cement'), (await get('po')).status], [60, 'PARTIALLY_RECEIVED']);
    for (const [step, cement, order] of [
      [() => set('d2', 'RECEIVED'), 110, 'RECEIVED'], [() => set('d2', 'DISPUTED'), 60, 'PARTIALLY_RECEIVED'], [() => set('d2', 'ACCEPTED'), 110, 'RECEIVED'],
      [() => del('d2'), 60, 'PARTIALLY_RECEIVED'], [() => del('d2', false), 110, 'RECEIVED'], [() => del('d2'), 60, 'PARTIALLY_RECEIVED'], [() => del('d1'), 10, 'APPROVED'],
    ] as [() => Promise<any>, number, string][]) {
      await as(OWNER); await step();
      assert.deepEqual([await stock('cement'), (await get('po')).status], [cement, order], String(step));
    }
    assert.equal(await effects(), 0);

    // Orders without matching lines follow the delivery's own status; moving a delivery frees the first order.
    await add('po2', 'purchaseOrders', 'PENDING_APPROVAL', { name: 'Not approved', items: 'Qty 5' });
    await as(BUYER); await add('d3', 'goodsReceipts', 'PARTIAL', { name: 'Third', purchaseOrderId: 'po2', items: 'some goods' });
    assert.equal((await get('po2')).status, 'PENDING_APPROVAL');
    await as(OWNER); await set('po2', 'APPROVED'); assert.equal((await get('po2')).status, 'PARTIALLY_RECEIVED');
    await as(OWNER); await set('d3', 'RECEIVED'); assert.equal((await get('po2')).status, 'RECEIVED');
    await as(OWNER); await set('d3', 'RECEIVED', { purchaseOrderId: 'po' });
    assert.deepEqual([(await get('po2')).status, (await get('po')).status], ['APPROVED', 'RECEIVED']);
    // A cancelled order stays cancelled, and a status set by hand is left alone until a delivery changes.
    await add('po3', 'purchaseOrders', 'CANCELLED', { name: 'Cancelled' }); await add('d4', 'goodsReceipts', 'RECEIVED', { name: 'x', purchaseOrderId: 'po3' });
    assert.equal((await get('po3')).status, 'CANCELLED');
    await add('po4', 'purchaseOrders', 'RECEIVED', { name: 'By hand', items: [line('A', 1)] });
    await as(OWNER); await set('po4', 'RECEIVED', { items: [line('A', 2)] }); assert.equal((await get('po4')).status, 'RECEIVED');
    // Another company's stock, a missing item and negative quantities are refused, and nothing is half saved.
    await as(BUYER);
    for (const bad of [line('x', 5, 'foreign'), line('x', 5, 'nope')]) await assert.rejects(() => add('bad', 'goodsReceipts', 'RECEIVED', { name: 'bad', items: [line('ok', 5, 'cement'), bad] }), /no longer exists/);
    await as(BUYER); await assert.rejects(() => add('bad', 'goodsReceipts', 'RECEIVED', { name: 'bad', items: [line('x', -5, 'cement')] }), /cannot be negative/);
    assert.deepEqual([await stock('cement'), await stock('foreign'), await effects()], [10, 5, 0]);

    // Supplier payments.
    await add('bill', 'apBills', 'OVERDUE', { name: 'Bill', vendorId: 'v1', total: 100.1, amountPaid: 0, currency: 'USD', dueDate: '2020-01-01' });
    const pay = (amount: number, more: any = {}) => ({ name: 'Pay', direction: 'PAYMENT', apBillId: 'bill', vendorId: 'v1', amount, currency: 'USD', ...more });
    const bill = async () => { const b = await get('bill'); return [b.status, b.amountPaid]; };
    await as(ACCOUNTS); await add('p1', 'payments', 'PENDING', pay(40.05)); assert.deepEqual(await bill(), ['OVERDUE', 0]);
    await as(ACCOUNTS); await set('p1', 'CLEARED'); assert.deepEqual(await bill(), ['PARTIALLY_PAID', 40.05]);
    await as(ACCOUNTS); await set('p1', 'RECONCILED', { reference: 'x' }); assert.deepEqual(await bill(), ['PARTIALLY_PAID', 40.05]);
    await as(ACCOUNTS); await assert.rejects(() => add('p2', 'payments', 'CLEARED', pay(60.06)), /still owed on the bill \(60\.05\)/);
    await as(ACCOUNTS); await add('p2', 'payments', 'CLEARED', pay(60.05)); assert.deepEqual(await bill(), ['PAID', 100.1]);
    for (const [more, message] of [[{ currency: 'ZAR' }, /same currency/], [{ vendorId: 'v2' }, /another supplier/], [{ amount: 0 }, /Enter the amount/]] as [any, RegExp][]) {
      await as(ACCOUNTS); await assert.rejects(() => set('p2', 'CLEARED', more), message);
    }
    // The bill cannot contradict its payments.
    await as(ACCOUNTS); await assert.rejects(() => set('bill', 'PARTIALLY_PAID', { amountPaid: 50 }), /Correct the payments/);
    await as(ACCOUNTS); await assert.rejects(() => set('bill', 'VOID'), /has supplier payments/);
    await as(OWNER); await assert.rejects(() => del('bill'), /has supplier payments/);
    await as(ACCOUNTS); await set('p2', 'CLEARED', { amount: 10 }); assert.deepEqual(await bill(), ['PARTIALLY_PAID', 50.05]);
    await as(ACCOUNTS); await set('p2', 'REVERSED'); assert.deepEqual(await bill(), ['PARTIALLY_PAID', 40.05]);
    await as(OWNER); await del('p1'); assert.deepEqual(await bill(), ['OVERDUE', 0]);
    await as(OWNER); await del('p1', false); assert.deepEqual(await bill(), ['PARTIALLY_PAID', 40.05]);
    // Moving a payment to another bill moves the money. Amounts typed before links stay.
    await add('bill2', 'apBills', 'PARTIALLY_PAID', { name: 'Bill 2', vendorId: 'v1', total: 200, amountPaid: 30, currency: 'USD' });
    await as(ACCOUNTS); await set('p1', 'CLEARED', { apBillId: 'bill2' });
    assert.deepEqual([await bill(), (await get('bill2')).amountPaid], [['OVERDUE', 0], 70.05]);
    await as(OWNER); await del('p1'); assert.deepEqual([(await get('bill2')).status, (await get('bill2')).amountPaid], ['PARTIALLY_PAID', 30]);
    await add('draft', 'apBills', 'DRAFT', { name: 'Draft', vendorId: 'v1', total: 10 });
    await as(ACCOUNTS); await assert.rejects(() => add('p3', 'payments', 'CLEARED', pay(5, { apBillId: 'draft' })), /Issue the bill first/);
    // Money coming in never touches a supplier bill.
    await as(ACCOUNTS); await add('p4', 'payments', 'CLEARED', pay(5, { direction: 'RECEIPT' })); assert.deepEqual(await bill(), ['OVERDUE', 0]);

    // Nobody signed in can read or write the links, or call the functions.
    await as(OWNER); await assert.rejects(() => db.exec('select * from public.record_effects'), /permission denied/);
    await as(OWNER); await assert.rejects(() => db.exec(`select public.app_link_order('${ORG}','po',true)`), /permission denied/);
    await root(); assert.ok((await db.query<any>(`select count(*)::int c from public.audit_logs where detail like '%from delivery%'`)).rows[0].c > 0);
    // Deleting a company still works and takes the links with it.
    await as(ACCOUNTS); await add('p5', 'payments', 'CLEARED', pay(5)); assert.equal(await effects(), 1);
    await db.exec(`delete from public.records where id='p5'`); assert.equal(await effects(), 0);
    console.log('PASS disposable PostgreSQL, all migrations, signed-in roles: deliveries update stock and orders, supplier payments update bills; no double counting; corrections, disputes, deletes, restores and reversals undo exactly their own part; bad links refused whole.');
  } finally { await db.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
