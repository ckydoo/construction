/* Fills in a time sheet's labour cost as it is saved. Pay is read with the
 * person's own access, so someone who may not open staff records never triggers it. */
import { isUncosted, labourCostFor, nextLabourCost, UNCOSTED_WARNING } from './labour-cost';
import { supabase } from './supabase';

type Row = Record<string, any>;
const LOCKED = ['APPROVED', 'POSTED'];

export async function withLabourCost(orgId: string, resource: string, row: Row, prior: Row | null): Promise<Row> {
  // The database locks an approved time sheet, so nothing on it may change here.
  if (resource !== 'timesheets' || !row.employeeId || !row.projectId || LOCKED.includes(String(prior?.status || ''))) return row;
  try {
    const sb = await supabase();
    const ids = [row.employeeId, row.projectId, prior?.employeeId, prior?.projectId].filter(Boolean).map(String);
    const [{ data }, { data: org }] = await Promise.all([
      sb.from('records').select('id,resource,data').eq('organization_id', orgId).in('resource', ['employees', 'projects']).in('id', [...new Set(ids)]).is('deleted_at', null),
      sb.from('organizations').select('base_currency').eq('id', orgId).maybeSingle(),
    ]);
    const of = (resource: string, id: unknown) => (data || []).find(r => r.resource === resource && r.id === id)?.data as Row | undefined;
    const cost = (s: Row) => labourCostFor(s, of('employees', s.employeeId), String(of('projects', s.projectId)?.currency || org?.base_currency || 'USD'));
    return { ...row, labourCost: nextLabourCost(row, prior, cost(row), prior ? cost(prior) : null) };
  } catch { return row; /* the hours are saved; the missing cost is flagged when it is approved */ }
}

export const labourCostWarning = (resource: string, row: Row) => resource === 'timesheets' && isUncosted(row) ? UNCOSTED_WARNING : undefined;
