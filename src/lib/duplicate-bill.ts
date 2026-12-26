/* A draft bill may repeat a supplier's invoice number, but the person is told at
 * once. The database stops the repeat when it is issued
 * (app_stop_duplicate_bill in 20261230000000_wallet_mirror_and_duplicate_bills.sql). */
import { fetchAll } from './fetch';

export const billNumber = (v: unknown) => String(v ?? '').replace(/\s/g, '').toUpperCase();
const name = (v: unknown) => String(v ?? '').trim().toLowerCase();
type Bill = Record<string, any>;

export function sameSupplierBill(a: Bill, b: Bill): boolean {
  if (!billNumber(a.vendorInvoiceNo) || billNumber(a.vendorInvoiceNo) !== billNumber(b.vendorInvoiceNo)) return false;
  return !!a.vendorId && a.vendorId === b.vendorId || !!name(a.supplierName) && name(a.supplierName) === name(b.supplierName);
}

export async function duplicateBillWarning(orgId: string, resource: string, row: Bill): Promise<string | undefined> {
  if (resource !== 'apBills' || row.status === 'VOID' || !billNumber(row.vendorInvoiceNo)) return undefined;
  try {
    const bills = await fetchAll('records', q => q.eq('organization_id', orgId).eq('resource', 'apBills').is('deleted_at', null).neq('status', 'VOID').neq('id', row.id), 'id,number,data');
    const twin = bills.find(b => sameSupplierBill(row, b.data || {}));
    return twin ? `Supplier invoice ${String(row.vendorInvoiceNo).trim()} is also on bill ${twin.number}. Only one of them can be issued.` : undefined;
  } catch { return undefined; /* the bill is saved; a missed hint must not undo it */ }
}
