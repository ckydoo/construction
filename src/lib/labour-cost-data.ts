/* Fills in how a person is paid, and a time sheet's labour cost, as they are saved. Pay is read with the
 * person's own access, so someone who may not open staff records never triggers it. */
import { isUncosted, labourCostFor, nextLabourCost, UNCOSTED_WARNING } from './labour-cost';
import { normalisePay, startingBasis } from './pay-settings';
import { supabase } from './supabase';

type Row = Record<string, any>;
const LOCKED = ['APPROVED', 'POSTED'];

/** Says on the staff record whether the pay is for a month, a week or an hour, so a later change in Settings cannot alter it. */
export async function withPayBasis(orgId: string, resource: string, row: Row, prior: Row | null): Promise<Row> {
  if (resource !== 'employees' || row.payBasis) return row;
  const { data: org, error } = await (await supabase()).from('organizations').select('config').eq('id', orgId).maybeSingle();
  if (error) throw error;
  return { ...row, payBasis: startingBasis(prior, normalisePay((org?.config as Row | null)?.pay)) };
}

export async function withLabourCost(orgId: string, resource: string, row: Row, prior: Row | null): Promise<Row> {
  // The database locks an approved time sheet, so nothing on it may change here.
  if (resource !== 'timesheets' || !row.employeeId || !row.projectId || LOCKED.includes(String(prior?.status || ''))) return row;
  try {
    const sb = await supabase();
    const ids = [row.employeeId, row.projectId, prior?.employeeId, prior?.projectId].filter(Boolean).map(String);
    const [{ data }, { data: org }] = await Promise.all([
      sb.from('records').select('id,resource,data').eq('organization_id', orgId).in('resource', ['employees', 'projects']).in('id', [...new Set(ids)]).is('deleted_at', null),
      sb.from('organizations').select('base_currency,config').eq('id', orgId).maybeSingle(),
    ]);
    const of = (resource: string, id: unknown) => (data || []).find(r => r.resource === resource && r.id === id)?.data as Row | undefined;
    const pay = normalisePay((org?.config as Row | null)?.pay);
    const cost = (s: Row) => labourCostFor(s, of('employees', s.employeeId), String(of('projects', s.projectId)?.currency || org?.base_currency || 'USD'), pay);
    return { ...row, labourCost: nextLabourCost(row, prior, cost(row), prior ? cost(prior) : null) };
  } catch { return row; /* the hours are saved; the missing cost is flagged when it is approved */ }
}

export const labourCostWarning = (resource: string, row: Row) => resource === 'timesheets' && isUncosted(row) ? UNCOSTED_WARNING : undefined;
