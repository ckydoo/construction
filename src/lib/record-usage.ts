/* "Is anything still using this record?" Deleting a record that others point
 * at leaves jobs without a client and invoices that cannot be opened, so every
 * delete asks this first. It reads with the service key because the person
 * deleting may not be allowed to see everything that depends on the record;
 * only section names and counts are ever returned. */
import { RESOURCES, RESOURCE_MAP } from './resources';
import { hasServiceKey, supabase, supabaseAdmin, dbError } from './supabase';

export type Usage = { label: string; count: number };

/** Every field name, across all registers, that can point at this register. */
export function referenceKeys(resource: string): string[] {
  return Array.from(new Set(RESOURCES.flatMap(r => r.fields.filter(f => f.type === 'ref' && f.ref === resource).map(f => f.key))));
}

/** Short enough to be shown whole in a toast (user-message.ts drops anything over 180 characters). */
export function usageMessage(name: string, usage: Usage[]): string {
  for (let shown = Math.min(3, usage.length); shown > 0; shown--) {
    const parts = usage.slice(0, shown).map(u => `${u.label} (${u.count})`);
    const text = `${name} is still used in ${parts.join(', ')}${usage.length > shown ? ' and more' : ''}. Change or delete those first, or keep it.`;
    if (text.length <= 150) return text;
  }
  return `${name} is still used by other records. Change or delete those first, or keep it.`;
}

const MAX_ROWS = 1000;

/** What still points at `id`, leaving out records that are being deleted with it. */
export async function recordUsage(orgId: string, resource: string, id: string, deleting: string[] = [id]): Promise<Usage[]> {
  const safe = String(id).replace(/["\\,()]/g, '');
  if (!safe) return [];
  const sb = hasServiceKey() ? supabaseAdmin() : await supabase();
  const or = referenceKeys(resource).map(k => `data->>${k}.eq."${safe}"`);
  or.push(`and(data->>sourceResource.eq."${resource}",data->>sourceId.eq."${safe}")`);
  if (resource === 'projects') or.push(`project_id.eq."${safe}"`);
  const { data, error } = await sb.from('records').select('id,resource')
    .eq('organization_id', orgId).is('deleted_at', null).or(or.join(',')).limit(MAX_ROWS);
  if (error) dbError(error);
  const skip = new Set(deleting);
  const counts = new Map<string, number>();
  for (const r of data || []) if (!skip.has(r.id)) counts.set(r.resource, (counts.get(r.resource) || 0) + 1);
  const usage = Array.from(counts, ([key, count]) => ({ label: RESOURCE_MAP[key]?.label || key, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  if (resource === 'inventory') {
    // Deliveries name their stock items inside their lines, not in a field of their own.
    const { count, error: e } = await sb.from('records').select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId).eq('resource', 'goodsReceipts').is('deleted_at', null).contains('data', { items: [{ stockItemId: id }] });
    if (e) dbError(e);
    if (count) usage.push({ label: RESOURCE_MAP.goodsReceipts.label, count });
  }

  if (resource === 'clients') {
    const { count, error: e } = await sb.from('wallet_transactions').select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId).eq('client_id', id);
    if (e) dbError(e);
    if (count) usage.push({ label: 'Client wallet movements', count });
  }
  const loginKey = resource === 'employees' ? 'staff_employee_id' : ['clients', 'subcontractors'].includes(resource) ? 'entity_id' : null;
  if (loginKey) {
    const { count, error: e } = await sb.from('memberships').select('user_id', { count: 'exact', head: true })
      .eq('organization_id', orgId).eq(loginKey, id);
    if (e) dbError(e);
    if (count) usage.push({ label: 'Users & roles', count });
  }
  return usage;
}
