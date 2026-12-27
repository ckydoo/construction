/* What each subcontractor has claimed, been paid and is owed later. A claim is a
 * supplier bill linked to the subcontract; retention is a line below zero on it,
 * and a release is a bill that pays it back. Pure. */
import { normaliseLines } from './financial';
import { billOutstanding, billRetention } from './payables';
import { round2 } from './round';

type Row = Record<string, any>;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const up = (v: unknown) => String(v || '').toUpperCase();
export const isSubcontract = (c: Row) => c.kind === 'Subcontract';

/** The work on one bill, before retention and VAT. */
export function subcontractWork(bill: Row): number {
  const lines = normaliseLines(bill.items);
  return round2(lines.length ? lines.filter(l => l.source !== 'retention').reduce((t, l) => t + l.total, 0) : num(bill.amount) || num(bill.total));
}
export type SubcontractSummary = {
  id: string; number: string; name: string; company: string; status: string; value: number; retentionPct: number;
  claimed: number; held: number; /** Checked and not paid yet. */ toPay: number; paid: number; claims: number; section: string;
  /** Papers of theirs that have run out, in words. */ papers?: string;
};
export function subcontractSummaries(contracts: Row[], bills: Row[], companies: Map<string, string>): SubcontractSummary[] {
  return contracts.filter(c => isSubcontract(c) && up(c.status) !== 'TERMINATED').map(c => {
    const mine = bills.filter(b => b.contractId === c.id && up(b.status) !== 'VOID'), work = mine.filter(b => subcontractWork(b) > 0);
    const last = [...work].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
    const sum = (rows: Row[], f: (b: Row) => number) => round2(rows.reduce((t, b) => t + f(b), 0));
    return { id: String(c.id), number: String(c.number || ''), name: String(c.name || c.title || ''), company: companies.get(String(c.counterparty || '')) || '', status: up(c.status), value: num(c.value), retentionPct: num(c.retentionPct),
      claimed: sum(work, subcontractWork), held: sum(mine, billRetention), toPay: sum(mine, billOutstanding), paid: sum(mine, b => num(b.amountPaid)), claims: work.length, section: String(last?.section || '') };
  });
}

export type SubcontractClaim = { previous: number; claim: number; retention: number; net: number };
/** `done` is the value of all their work to date, as agreed with them. */
export function workOutSubcontract(s: Pick<SubcontractSummary, 'claimed'>, done: number, retentionPct: number): SubcontractClaim {
  const claim = round2(num(done) - s.claimed), retention = claim > 0 ? round2(claim * Math.min(100, Math.max(0, num(retentionPct))) / 100) : 0;
  return { previous: s.claimed, claim, retention, net: round2(claim - retention) };
}
