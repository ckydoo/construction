/* Reads the papers that expire, in one query, within what this person may see. */
import { rowAllowed, visibleResources, type Scope } from './access';
import type { AuthCtx } from './auth';
import { isExternal } from './catalog';
import { fetchAll } from './fetch';
import { PAPER_RESOURCES, expiredPapers, paperFilter, papersOf, sortPapers, type Paper } from './papers';

const today = () => new Date().toISOString().slice(0, 10);
export async function loadPapers(a: AuthCtx, scope: Scope): Promise<Paper[]> {
  if (isExternal(a.role)) return [];
  const may = visibleResources(a), wanted = PAPER_RESOURCES.filter(r => may.includes(r));
  if (!wanted.length) return [];
  const found = await fetchAll('records', q => q.eq('organization_id', a.orgId).in('resource', wanted).is('deleted_at', null).or(paperFilter), 'id,resource,project_id,number,title,status,data');
  const rows = found.map(r => ({ resource: String(r.resource), row: { ...(r.data || {}), id: r.id, number: r.number, title: r.title, status: r.status, projectId: r.project_id } as Record<string, any> })).filter(x => rowAllowed(scope, x.resource, x.row));
  const ids = Array.from(new Set(rows.filter(x => x.resource === 'certifications').map(x => String(x.row.employeeId || '')).filter(Boolean)));
  const people = new Map<string, string>();
  if (ids.length && may.includes('employees')) for (let i = 0; i < ids.length; i += 100) for (const e of await fetchAll('records', q => q.eq('organization_id', a.orgId).eq('resource', 'employees').in('id', ids.slice(i, i + 100)), 'id,title')) people.set(String(e.id), String(e.title || ''));
  return sortPapers(rows.flatMap(x => papersOf(x.resource, x.row, today(), people)));
}

/** Said when a subcontract is saved with a company whose papers have run out. */
export async function subcontractPaperWarning(orgId: string, resource: string, row: Record<string, any>): Promise<string | undefined> {
  if (resource !== 'contracts' || row.kind !== 'Subcontract' || !row.counterparty || row.status === 'TERMINATED') return undefined;
  try {
    const [firm] = await fetchAll('records', q => q.eq('organization_id', orgId).eq('resource', 'subcontractors').eq('id', String(row.counterparty)).is('deleted_at', null), 'id,title,data');
    const said = expiredPapers(firm && { ...firm.data, id: firm.id }, today());
    return said && `${said}. Ask ${firm.title || 'the subcontractor'} for a new one before they start.`;
  } catch { return undefined; /* the contract is saved; a missed hint must not undo it */ }
}
