import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { buildScope } from '@/lib/access';
import { canRead } from '@/lib/catalog';
import { readGuard, writeGuard } from '@/lib/guard';
import { fetchAll } from '@/lib/fetch';
import { billPaymentDraft, deliveryDraft, orderBillDraft, orderDraft } from '@/lib/linked-draft';
import { resourceFullyEnabled } from '@/lib/module-visibility';
import { getRecord } from '@/lib/records';

const NEXT: Record<string, string[]> = { requisitions: ['purchaseOrders'], purchaseOrders: ['goodsReceipts', 'apBills'], apBills: ['payments'] };
/** Starting values for the next record: an order for a request, a delivery or a bill for an order, a payment for a bill. Saves nothing. */
export async function GET(req: Request, { params }: { params: Promise<{ org: string }> }) {
  const a = await apiAuth((await params).org);
  if (!a) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const url = new URL(req.url), from = String(url.searchParams.get('from')), id = String(url.searchParams.get('id'));
  const asked = url.searchParams.get('to'), target = asked ? NEXT[from]?.find(t => t === asked) : NEXT[from]?.[0];
  if (!target) return NextResponse.json({ error: 'Choose a request, an order or a supplier bill.' }, { status: 400 });
  const g = readGuard(a.config, a.role, from) || writeGuard(a.config, a.role, target); if (g) return g;
  const source = await getRecord(a.orgId, from, id, await buildScope(a));
  if (!source) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const today = new Date().toISOString().slice(0, 10);
  if (from === 'apBills') return NextResponse.json({ values: billPaymentDraft(source, today) });
  // Both reads use the person's own access, enforced by the database.
  const live = (resource: string, more: (q: any) => any = q => q) => fetchAll('records', q => more(q.eq('organization_id', a.orgId).eq('resource', resource).is('deleted_at', null)), 'id,title,status,data');
  const rows = (list: any[]) => list.map(d => ({ ...d.data, id: d.id, status: d.status }));
  if (from === 'requisitions') {
    const orders = rows(await live('purchaseOrders', q => q.eq('data->>requisitionId', id))), values = orderDraft(source, orders, today);
    if (values) return NextResponse.json({ values });
    return NextResponse.json({ error: `Everything on this request is already on ${orders.filter(o => o.status !== 'CANCELLED').map(o => o.number).filter(Boolean).join(' and ') || 'another order'}. Open that order to change it.` }, { status: 409 });
  }
  if (target === 'apBills') {
    const [arrived, bills] = await Promise.all(['goodsReceipts', 'apBills'].map(r => live(r, q => q.eq('data->>purchaseOrderId', id))));
    return NextResponse.json({ values: orderBillDraft(source, rows(arrived), rows(bills), today) });
  }
  const [deliveries, stock] = await Promise.all([
    live('goodsReceipts', q => q.eq('data->>purchaseOrderId', id)),
    resourceFullyEnabled(a.config, 'inventory') && canRead(a.role, 'inventory') ? live('inventory', q => q.neq('status', 'DISCONTINUED')) : [],
  ]);
  return NextResponse.json({ values: deliveryDraft(source, deliveries.map(d => ({ ...d.data, status: d.status })),
    stock.map(s => ({ id: s.id, name: s.data?.name, unit: s.data?.unit })), today) });
}
