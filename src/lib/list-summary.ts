/* Counts for the quick filters above a list, and the totals below it. */
import type { ResourceDef } from './resources';
import { listRecords, searchOr } from './records';
import { hasTotals, listViews, summariseRows, viewFilter, type ListSummary } from './list-views';
import { scopePortal, type Scope } from './access';
import { fetchAll } from './fetch';
import { supabase, dbError } from './supabase';

export async function listSummary(orgId: string, def: ResourceDef, p: { q?: string; status?: string; projectId?: string }, scope: Scope | undefined, today: string): Promise<ListSummary> {
  // Outside logins only ever count rows that pass every portal rule.
  if (scopePortal(scope)) return summariseRows(def.id, (await listRecords(orgId, def, { ...p, all: true }, scope)).rows, today);
  const or = searchOr(p.q || '');
  const narrow = (query: any) => {
    let q = query.eq('organization_id', orgId).eq('resource', def.id).is('deleted_at', null);
    if (p.status && p.status !== 'ALL') q = q.eq('status', p.status);
    if (p.projectId && p.projectId !== 'ALL') q = q.eq('project_id', p.projectId);
    return or ? q.or(or) : q;
  };
  if (hasTotals(def.id)) {
    const rows = await fetchAll('records', narrow, 'id,status,dueDate:data->>dueDate,currency:data->>currency,total:data->>total,amountPaid:data->>amountPaid');
    return summariseRows(def.id, rows, today);
  }
  const sb = await supabase();
  const count = async (filter?: string) => {
    const base = narrow(sb.from('records').select('id', { count: 'exact', head: true }));
    const { count: n, error } = await (filter ? base.or(filter) : base);
    if (error) dbError(error);
    return n || 0;
  };
  const views = listViews(def.id);
  const [all, ...counts] = await Promise.all([count(), ...views.map(view => count(viewFilter(def.id, view, today)))]);
  return { all, counts: Object.fromEntries(views.map((view, i) => [view.id, counts[i]])), totals: {} };
}
