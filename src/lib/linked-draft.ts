/* What to fill in when a delivery is recorded against an order, or a payment
 * against a supplier bill. Pure, so it can be checked without a database. */
import { normaliseLines, type DocLine } from './financial';
import { billOutstanding } from './payables';

type Row = Record<string, any>;
/** Same comparison as app_link_name in 20261228000000_linked_records.sql. */
export const lineName = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
export const delivered = (row: Row) => ['RECEIVED', 'PARTIAL', 'ACCEPTED'].includes(String(row.status || '').toUpperCase());
const tidy = (n: number) => Math.round(n * 1e6) / 1e6;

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
