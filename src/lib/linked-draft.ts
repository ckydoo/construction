/* What to fill in when a delivery is recorded against an order, or a payment
 * against a supplier bill. Pure, so it can be checked without a database. */
import { financialTotalsPatch, normaliseLines, type DocLine } from './financial';
import { billOutstanding } from './payables';

type Row = Record<string, any>;
/** Same comparison as app_link_name in 20261228000000_linked_records.sql. */
export const lineName = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
export const delivered = (row: Row) => ['RECEIVED', 'PARTIAL', 'ACCEPTED'].includes(String(row.status || '').toUpperCase());
const tidy = (n: number) => Math.round(n * 1e6) / 1e6;

/** Lines left once the same-named lines on other records are taken off. Prices are kept. */
function leftOver(items: unknown, used: DocLine[]): DocLine[] {
  const gone = new Map<string, number>();
  for (const l of used) gone.set(lineName(l.description), (gone.get(lineName(l.description)) || 0) + l.qty);
  return (Array.isArray(items) ? normaliseLines(items) : []).flatMap(({ source: _source, stockItemId: _stock, ...l }) => {
    const name = lineName(l.description), had = Math.min(l.qty, gone.get(name) || 0);
    gone.set(name, (gone.get(name) || 0) - had);
    const qty = tidy(l.qty - had);
    return qty > 0 ? [{ ...l, qty, total: had ? money(qty * l.unitPrice) : l.total }] : [];
  });
}
const linesOf = (rows: Row[]) => rows.flatMap(r => normaliseLines(r.items));
const money = (n: number) => Math.round(n * 100) / 100;

/** An order for what an approved request asked for and no other order covers yet. Null when nothing is left. */
export function orderDraft(request: Row, orders: Row[], today: string): Row | null {
  const items = leftOver(request.items, linesOf(orders.filter(o => String(o.status) !== 'CANCELLED')));
  if (!items.length && (Array.isArray(request.items) && normaliseLines(request.items).length || orders.some(o => String(o.status) !== 'CANCELLED'))) return null;
  return { name: request.name || request.title || `Order for ${request.number || 'request'}`, projectId: request.projectId || '', requisitionId: request.id, orderDate: today, deliveryDate: request.requiredDate || '', items,
    ...financialTotalsPatch('purchaseOrders', {}, items) };
}

/** A supplier bill for what has arrived on an order and is not billed yet, at the order's prices.
 * Before any delivery is recorded, it covers whatever is not billed. */
export function orderBillDraft(order: Row, deliveries: Row[], bills: Row[], today: string): Row {
  const live = bills.filter(b => String(b.status) !== 'VOID'), arrived = deliveries.filter(delivered), notHere = remainingLines(order, arrived);
  const items = leftOver(order.items, [...linesOf(live), ...(linesOf(arrived).length ? notHere : [])]), vatPct = Number(order.vatPct) || 0;
  const net = money(items.reduce((t, l) => t + l.total, 0)), vatAmount = money(net * vatPct / 100);
  const left = money(Math.max(0, (Number(order.amount) || 0) - live.reduce((t, b) => t + (Number(b.total) || 0), 0)));
  return { name: `Bill for ${order.number || order.name || 'order'}`, purchaseOrderId: order.id, projectId: order.projectId || '', vendorId: order.vendorId || '', section: order.section || '',
    ...(arrived.length === 1 && arrived[0].id ? { goodsReceiptId: arrived[0].id } : {}), billDate: today, currency: order.currency || 'USD', items,
    ...(net ? { amount: net, ...(vatAmount ? { vatAmount } : {}), total: money(net + vatAmount) } : !normaliseLines(order.items).length && left ? { total: left } : {}), status: 'DRAFT' };
}

/** Order lines still to arrive. A line whose name is exactly one stock item is matched to it, for the person to check. */
export function remainingLines(order: Row, deliveries: Row[], stock: { id: string; name: unknown; unit?: unknown }[] = []): DocLine[] {
  const arrived = new Map<string, number>();
  for (const l of deliveries.filter(delivered).flatMap(d => normaliseLines(d.items)))
    arrived.set(lineName(l.description), (arrived.get(lineName(l.description)) || 0) + l.qty);
  const out: DocLine[] = [];
  for (const l of Array.isArray(order.items) ? normaliseLines(order.items) : []) {
    const name = lineName(l.description), had = Math.min(l.qty, arrived.get(name) || 0);
    arrived.set(name, (arrived.get(name) || 0) - had);
    const qty = tidy(l.qty - had);
    if (qty <= 0) continue;
    const same = stock.filter(s => lineName(s.name) === name);
    const item = same.length === 1 && (!same[0].unit || !l.unit || lineName(same[0].unit) === lineName(l.unit)) ? same[0] : null;
    out.push({ description: l.description, detail: l.detail, qty, unitPrice: 0, total: 0,
      ...(l.unit || item?.unit ? { unit: l.unit || String(item!.unit) } : {}), ...(item ? { stockItemId: item.id } : {}) });
  }
  return out;
}

export function deliveryDraft(order: Row, deliveries: Row[], stock: { id: string; name: unknown; unit?: unknown }[], today: string): Row {
  return { name: `Delivery for ${order.number || order.name || 'order'}`, purchaseOrderId: order.id, projectId: order.projectId || '', vendorId: order.vendorId || '',
    receivedDate: today, items: remainingLines(order, deliveries, stock), status: 'RECEIVED' };
}

export function billPaymentDraft(bill: Row, today: string): Row {
  return { name: `Payment for ${bill.vendorInvoiceNo || bill.number || bill.name || 'supplier bill'}`, direction: 'PAYMENT', apBillId: bill.id, vendorId: bill.vendorId || '',
    projectId: bill.projectId || '', paymentDate: today, amount: billOutstanding(bill), currency: bill.currency || 'USD', status: 'CLEARED' };
}
