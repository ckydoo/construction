/* What an outside login (a client or a subcontractor) may see of a record that
 * is otherwise in its scope. buildScope decides WHICH jobs an outside login
 * reaches; these rules keep the builder's own figures and unfinished work off
 * those jobs. The matching database rules for whole rows are in
 * 20261223000000_portal_private_rows.sql. */
import type { ResourceDef } from './resources';

export type PortalKind = 'client' | 'subcontractor';

export function portalKind(role: string): PortalKind | null {
  return role === 'CLIENT_EXTERNAL' ? 'client' : role === 'SUBCONTRACTOR_EXTERNAL' ? 'subcontractor' : null;
}

// `council` holds notes on what an inspector wants fixed. Only the app leaves it out; the database function hides the money.
const JOB_COST_FIELDS = ['budget', 'costToDate', 'proposedEstimateCost'];
const PRIVATE_FIELDS: Record<PortalKind, Record<string, string[]>> = {
  client: { projects: [...JOB_COST_FIELDS, 'council'], changeOrders: ['approvalActorId', 'approvedBy'] },
  subcontractor: { projects: [...JOB_COST_FIELDS, 'council', 'contractValue', 'fundedAmount', 'remainingToFund'] },
};

const text = (v: unknown) => String(v ?? '').toUpperCase();

/** False for rows an outside login must never see, even on its own job. */
export function portalRowVisible(kind: PortalKind, resource: string, row: Record<string, any>, entityId: string | null): boolean {
  if (text(row.status) === 'DRAFT') return false;
  if (resource === 'budgets') return false;
  if (kind === 'client') {
    // Money paid out, and agreements with subcontractors and suppliers, are the builder's business.
    if (resource === 'payments') return text(row.direction) === 'RECEIPT';
    if (resource === 'contracts') return !row.counterparty && !['SUBCONTRACT', 'SUPPLY AGREEMENT'].includes(text(row.kind));
    return true;
  }
  if (['contracts', 'purchaseOrders', 'timesheets'].includes(resource))
    return !!entityId && [row.counterparty, row.submittedBy, row.subcontractorId].includes(entityId);
  return true;
}

/** Remove the builder's own figures from a row before it leaves the server. */
export function portalRow<T extends Record<string, any>>(kind: PortalKind | null, resource: string, row: T): T {
  const hidden = kind ? PRIVATE_FIELDS[kind][resource] : undefined;
  if (!hidden) return row;
  const out: Record<string, any> = { ...row };
  for (const key of hidden) delete out[key];
  return out as T;
}

/** The same register definition without the private fields, for tables, exports and documents. */
export function portalDef<D extends ResourceDef | undefined>(def: D, role: string): D {
  const kind = portalKind(role);
  const hidden = def && kind ? PRIVATE_FIELDS[kind][def.id] : undefined;
  if (!def || !hidden) return def;
  return { ...def, fields: def.fields.filter(f => !hidden.includes(f.key)), columns: def.columns.filter(c => !hidden.includes(c)) } as D;
}
