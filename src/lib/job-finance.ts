/* One job's money, by section: what was priced, what it costs, what has been
 * claimed and what is held back. Pure, so every figure can be checked without a
 * page. All amounts are in the job's own currency. */
import { isUncosted } from './labour-cost';
import { normaliseLines, type DocLine } from './financial';
import { clientQuoteLines } from './client-pricing';
import { billCost, recognisedBill } from './payables';
import { groupSections, OTHER_WORK, round2, sectionTitle } from './quote-pricing';
import { toBase, type CurrencyConfig } from './currency';

type Row = Record<string, any>;
const up = (v: unknown) => String(v || '').toUpperCase();
const num = (v: unknown) => { const n = Number(v || 0); return Number.isFinite(n) ? n : 0; };
const sum = (rows: Row[], pick: (r: Row) => number) => round2(rows.reduce((t, r) => t + pick(r), 0));
const share = (part: number, whole: number) => whole ? part / whole : 0;

export const approvedVariation = (v: Row) => ['APPROVED', 'INCLUDED_IN_CERT'].includes(up(v.status));
/** The cost of a variation is kept on its own budget record, so a client never sees it.
 *  It only counts once the variation is approved. */
export function countedBudgets(budgets: Row[], changeOrders: Row[]): Row[] {
  const approved = new Set(changeOrders.filter(approvedVariation).map(v => String(v.id)));
  return budgets.filter(b => b.changeOrderId ? approved.has(String(b.changeOrderId)) : ['APPROVED', 'REVISED', 'CLOSED'].includes(up(b.status)));
}

/** Claims and costs saved earlier may hold either name for the work without a section. */
const isUnnamed = (section?: string) => !section || section === OTHER_WORK || section === 'Work';

export type WorkLine = { index: number; description: string; qty: number; unit: string; itemNo?: string; price: number };
export type WorkRow = { /** The work that was given no section. */ unnamed?: boolean; /** "work" or "var:<id>". */ key: string; name: string; note?: string; price: number; lines: WorkLine[] };

/** What the client is paying for: the contract's sections, then each approved variation. */
export function pricedWork(project: Row, contracts: Row[], changeOrders: Row[], quotedLines: DocLine[] = []): WorkRow[] {
  const prime = contracts.filter(c => (!c.kind || c.kind === 'Prime contract') && !['DRAFT', 'TERMINATED'].includes(up(c.status)));
  const value = round2(num(project.contractValue) || sum(prime, c => num(c.value)));
  const own = prime.flatMap(c => normaliseLines(c.items));
  const matches = (lines: DocLine[]) => lines.length > 0 && Math.abs(lines.reduce((t, l) => t + l.total, 0) - value) < 1;
  // Lines that no longer add up to the contract would claim the wrong amount.
  const lines = matches(own) ? own : matches(quotedLines) ? quotedLines : [];
  const rows: WorkRow[] = lines.length
    ? groupSections(lines).map((g, _i, all) => ({ key: 'work', name: sectionTitle(g.name, all), ...(g.name ? {} : { unnamed: true }), price: round2(g.rows.reduce((t, r) => t + r.line.total, 0)),
      lines: g.rows.map(({ line: l, index }) => ({ index, description: l.description, qty: l.qty, unit: l.unit || '', itemNo: l.itemNo, price: l.total })) }))
    : value > 0 ? [{ key: 'work', name: 'Contract works', price: value, lines: [] }] : [];
  // The rounding of a long BOQ stays with its largest section.
  const gap = round2(value - rows.reduce((t, r) => t + r.price, 0));
  if (gap && rows.length) { const big = rows.reduce((a, b) => b.price > a.price ? b : a); big.price = round2(big.price + gap); }
  const approved = changeOrders.filter(approvedVariation).sort((a, b) => String(a.number || '').localeCompare(String(b.number || '')));
  return [...rows, ...approved.map((v, i) => ({ key: `var:${v.id}`, name: String(v.name || v.title || v.number), note: `Variation ${i + 1}${num(v.amount) < 0 ? ', work taken out' : ''}`, price: round2(num(v.amount)), lines: [] }))];
}

/* ---------- Claims ---------- */
const WORK = /^(work(:\d+)?|var:)/;
const isClaimLine = (l: DocLine) => WORK.test(l.source || '');
/** Claims that count: drafts too, so the same work is never claimed twice. An invoice made from a certificate repeats it. */
export function claimRecords(invoices: Row[], certificates: Row[], except?: string): Row[] {
  return [
    ...invoices.filter(i => up(i.status) !== 'VOID' && i.kind === 'CLAIM' && i.sourceResource !== 'paymentApps').map(r => ({ ...r, _resource: 'arInvoices' })),
    ...certificates.filter(c => normaliseLines(c.items).some(isClaimLine)).map(r => ({ ...r, _resource: 'paymentApps' })),
  ].filter(r => (r as Row).id !== except);
}
const lineTotal = (rows: Row[], pick: (l: DocLine) => boolean) => round2(rows.reduce((t, r) => t + normaliseLines(r.items).filter(pick).reduce((x, l) => x + l.total, 0), 0));
/** The work claimed on one record, before retention and deposit. */
export const workClaimed = (row: Row) => lineTotal([row], isClaimLine);
export const retentionHeldOn = (row: Row) => round2(-lineTotal([row], l => l.source === 'retention'));

export type ClaimRow = Omit<WorkRow, 'lines'> & { previous: number; lines: (WorkLine & { previous: number })[] };
export type ClaimBasis = {
  number: number; rows: ClaimRow[]; contract: number; retentionPct: number;
  /** Money already invoiced ahead of the work, and how much of it earlier claims have given back. */
  depositPct: number; depositLeft: number; earlierLeft: number; vatPct: number; otherCurrency: boolean;
  /** Deposit or stage invoices not sent yet, so not taken off. */ unsent: string[];
};
export function claimBasis(input: { project: Row; work: WorkRow[]; contracts: Row[]; quotation?: Row | null; invoices: Row[]; certificates: Row[]; currency: string; taxRate: number; editing?: string }): ClaimBasis {
  const same = (r: Row) => up(r.currency || input.currency) === up(input.currency);
  const live = input.invoices.filter(i => up(i.status) !== 'VOID');
  const claims = claimRecords(live.filter(same), input.certificates, input.editing);
  const claimed = claims.flatMap(c => normaliseLines(c.items)).filter(isClaimLine);
  const rows = input.work.map(row => {
    const mine = claimed.filter(l => row.key === 'work' ? !l.source!.startsWith('var:') && (l.section === row.name || !!row.unnamed && isUnnamed(l.section)) : l.source === row.key);
    const whole = round2(mine.filter(l => l.source === row.key).reduce((t, l) => t + l.total, 0));
    return { ...row, previous: round2(mine.reduce((t, l) => t + l.total, 0)), lines: row.lines.map(w => ({
      ...w, previous: round2(mine.filter(l => l.source === `work:${w.index}`).reduce((t, l) => t + l.total, 0) + whole * share(w.price, row.price)),
    })) };
  });
  const net = (i: Row) => num(i.amount ?? i.total);
  // A deposit the client has not been asked for yet cannot be taken off what they owe.
  const sent = (i: Row) => up(i.status) !== 'DRAFT';
  const deposits = sum(live.filter(i => same(i) && i.kind === 'DEPOSIT' && sent(i)), net);
  // Stage invoices made before claims were used carry no sections, so the next claim gives them back in full.
  const plain = live.filter(i => same(i) && i.id !== input.editing && sent(i) && !['DEPOSIT', 'CLAIM', 'RETENTION'].includes(i.kind));
  const given = (tag: string) => round2(-lineTotal(claims, l => l.source === tag));
  const prime = input.contracts.find(c => c.kind === 'Prime contract' && !['DRAFT', 'TERMINATED'].includes(up(c.status)));
  const base = input.work.filter(r => r.key === 'work').reduce((t, r) => t + r.price, 0);
  const last = [...live].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
  return {
    number: claims.reduce((n, c) => Math.max(n, num(c.certificateNo ?? c.claimNo)), 0) + 1, rows,
    contract: round2(input.work.reduce((t, r) => t + r.price, 0)),
    retentionPct: num(prime?.retentionPct ?? input.quotation?.retentionPct),
    depositPct: Math.round(share(deposits, base) * 1000000) / 10000,
    depositLeft: Math.max(0, round2(deposits - given('deposit'))), earlierLeft: Math.max(0, round2(sum(plain, net) - given('earlier'))),
    vatPct: last?.vatPct != null && last.vatPct !== '' ? num(last.vatPct) : input.taxRate,
    otherCurrency: live.some(i => !same(i)),
    unsent: live.filter(i => same(i) && !sent(i) && !['CLAIM', 'RETENTION'].includes(i.kind)).map(i => String(i.number || i.name || 'An invoice')),
  };
}

/** How much of the work the client has been asked to pay for, as a whole percentage. Draft claims do not count. */
export function claimedProgress(finance: { claim: Pick<ClaimBasis, 'contract' | 'otherCurrency'>; currency: string }, invoices: Row[], certificates: Row[]): number {
  if (!(finance.claim.contract > 0)) return 0;
  const sent = claimRecords(invoices, certificates).filter(r => !['DRAFT', 'REJECTED'].includes(up(r.status)) && up(r.currency || finance.currency) === up(finance.currency));
  return Math.min(100, Math.max(0, Math.floor(sent.reduce((t, r) => t + workClaimed(r), 0) / finance.claim.contract * 100 + 0.001)));
}

/** Contract value that no claim or other sent invoice covers yet. */
export const unbilledWork = (c: Pick<ClaimBasis, 'contract' | 'depositLeft' | 'earlierLeft' | 'otherCurrency'>, claimed: number) =>
  // Invoices in another currency cannot be compared with the contract, so nothing is said.
  c.otherCurrency ? 0 : Math.max(0, round2(c.contract - claimed - c.depositLeft - c.earlierLeft));

/** What the person entered: how much is done to date, by section key or by line. */
export type ClaimEntry = Record<string, number>;
export const rowKey = (r: { key: string; name: string }) => r.key === 'work' ? `work:${r.name}` : r.key;
export const lineKey = (index: number) => `line:${index}`;
export const pctOf = (part: number, whole: number) => whole ? Math.round(part / whole * 10000) / 100 : 0;
const cleanPct = (v: unknown) => Math.min(100, Math.max(0, num(v)));
/** Work measured again on site can come to more than was priced, so progress may pass 100%. */
export const MAX_DONE = 1000;
const donePct = (v: unknown) => Math.min(MAX_DONE, Math.max(0, num(v)));

export type ClaimResult = {
  rows: { key: string; name: string; note?: string; price: number; previous: number; done: number; claim: number }[];
  done: number; previous: number; claim: number; retention: number; deposit: number; earlier: number; net: number; vat: number; total: number; lines: DocLine[];
};
/** An untouched percentage claims exactly nothing, whatever it was rounded to. */
const doneValue = (price: number, previous: number, pct: number | undefined) =>
  pct === undefined || donePct(pct) === pctOf(previous, price) ? previous : round2(price * donePct(pct) / 100);

export function workOutClaim(basis: ClaimBasis, entry: ClaimEntry, opts: { retentionPct?: number; vatPct?: number } = {}): ClaimResult {
  const lines: DocLine[] = [];
  const add = (description: string, detail: string, total: number, source: string, section?: string) =>
    lines.push({ description, detail, qty: 1, unit: 'sum', unitPrice: total, total, ...(section ? { section } : {}), source });
  // Work taken out comes off in step with the rest, so it cannot be forgotten on the last claim.
  const step = () => { const work = basis.rows.map((r, i) => ({ r, done: made[i]?.done ?? 0 })).filter(x => x.r.key === 'work'); return Math.min(100, pctOf(work.reduce((t, x) => t + x.done, 0), work.reduce((t, x) => t + x.r.price, 0))); };
  const made: ClaimResult['rows'] = [];
  for (const r of basis.rows) made.push(workOutRow(r));
  function workOutRow(r: ClaimRow): ClaimResult['rows'][number] {
    const byLine = r.lines.some(l => entry[lineKey(l.index)] !== undefined);
    let done: number;
    if (byLine) {
      done = 0;
      for (const l of r.lines) {
        const to = doneValue(l.price, l.previous, entry[lineKey(l.index)]), now = round2(to - l.previous); done += to;
        if (now) add(l.description, `${pctOf(to, l.price)}% done to date, ${pctOf(l.previous, l.price)}% claimed before`, now, `work:${l.index}`, r.name);
      }
      done = round2(done);
      if (r.lines.every(l => donePct(entry[lineKey(l.index)] ?? pctOf(l.previous, l.price)) === 100) && Math.abs(done - r.price) < 1 && done !== r.price) {
        const last = [...lines].reverse().find(l => l.section === r.name); // the rounding of the section
        if (last) { last.total = round2(last.total + r.price - done); last.unitPrice = last.total; done = r.price; }
      }
    } else {
      done = doneValue(r.price, r.previous, entry[rowKey(r)] ?? (r.price < 0 ? Math.max(step(), pctOf(r.previous, r.price)) : undefined));
      const now = round2(done - r.previous);
      if (now) add(r.name, `${pctOf(done, r.price)}% done to date, ${pctOf(r.previous, r.price)}% claimed before`, now, r.key, r.key === 'work' ? r.name : undefined);
    }
    return { key: rowKey(r), name: r.name, note: r.note, price: r.price, previous: r.previous, done, claim: round2(done - r.previous) };
  }
  const rows = made;
  const total = (pick: (r: typeof rows[number]) => number) => round2(rows.reduce((t, r) => t + pick(r), 0));
  const done = total(r => r.done), previous = total(r => r.previous), claim = round2(done - previous);
  const retentionPct = cleanPct(opts.retentionPct ?? basis.retentionPct);
  const retention = claim > 0 ? round2(claim * retentionPct / 100) : 0;
  const room = Math.max(0, round2(claim - retention));
  const finished = basis.contract > 0 && done >= basis.contract - 0.005;
  const deposit = Math.min(room, basis.depositLeft, finished ? basis.depositLeft : round2(Math.max(0, claim) * basis.depositPct / 100));
  const earlier = Math.min(round2(room - deposit), basis.earlierLeft);
  if (retention) add(`Less retention, ${retentionPct}%`, 'Held until it is due for release', -retention, 'retention');
  if (deposit) add('Less deposit already invoiced', '', -deposit, 'deposit');
  if (earlier) add('Less earlier invoices', '', -earlier, 'earlier');
  const net = round2(claim - retention - deposit - earlier), vat = round2(net * num(opts.vatPct ?? basis.vatPct) / 100);
  return { rows, done, previous, claim, retention, deposit, earlier, net, vat, total: round2(net + vat), lines };
}

/* ---------- Retention ---------- */
export type Retention = { held: number; released: number; /** On a release invoice that is not sent yet. Still held, but not free to release again. */ drafted: number; left: number; pct: number; finalDate: string | null; due: number; months: number };
/** What to release next: what is due, else the first half, else the rest. */
export function suggestedRelease(r: Retention): number {
  const free = Math.max(0, round2(r.left - r.drafted)), half = round2(r.held / 2 - r.released - r.drafted);
  return Math.min(free, r.due > 0 ? r.due : half > 0 ? half : free);
}
/** Usually half is released when the work is complete and the rest when the defects period ends. */
export function retentionState(project: Row, contracts: Row[], invoices: Row[], certificates: Row[], today: string, quotation?: Row | null): Retention {
  const live = invoices.filter(i => up(i.status) !== 'VOID');
  const held = round2(claimRecords(live, certificates).reduce((t, r) => t + retentionHeldOn(r), 0));
  const releases = (draft: boolean) => sum(live.filter(i => i.kind === 'RETENTION' && (up(i.status) === 'DRAFT') === draft), i => num(i.amount ?? i.total));
  const released = releases(false), drafted = releases(true);
  const prime = contracts.find(c => c.kind === 'Prime contract' && !['DRAFT', 'TERMINATED'].includes(up(c.status)));
  const months = prime?.defectsPeriod != null && prime.defectsPeriod !== '' ? num(prime.defectsPeriod) : 6;
  const complete = up(project.status) === 'CLOSED' || up(project.status) === 'COMPLETED' || num(project.progress) >= 100;
  const from = String(project.closedOn || project.actualCompletion || project.endDate || '').slice(0, 10);
  let finalDate: string | null = null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(from)) {
    const [y, m, d] = from.split('-').map(Number), last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
    finalDate = new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
  }
  const due = !complete ? 0 : finalDate && finalDate <= today ? held : round2(held / 2);
  return { held, released, drafted, left: Math.max(0, round2(held - released)), pct: num(prime?.retentionPct ?? quotation?.retentionPct), finalDate, due: Math.max(0, round2(due - released - drafted)), months };
}

/* ---------- Cost by section ---------- */
export type SectionCost = { key: string; name: string; note?: string; price: number; budget: number; cost: number; onOrder: number; remaining: number };
export const NO_SECTION = 'Not given a section';
/** A record names one section, or its lines do, or it follows the order it belongs to. */
function split(row: Row, amount: number, order?: Row): { name: string; amount: number }[] {
  if (row.section) return [{ name: String(row.section), amount }];
  const lines = normaliseLines(row.items).filter(l => l.source !== 'retention'), total = lines.reduce((t, l) => t + l.total, 0);
  if (total > 0 && lines.some(l => l.section)) return groupSections(lines).map(g => ({ name: g.name, amount: amount * g.rows.reduce((t, r) => t + r.line.total, 0) / total }));
  return order ? split(order, amount) : [{ name: '', amount }];
}
export function costBySection(input: { project: Row; work: WorkRow[]; budgets: Row[]; changeOrders: Row[]; quotedCost?: DocLine[]; purchaseOrders: Row[]; apBills: Row[]; expenses: Row[]; timesheets: Row[]; workOrders: Row[]; currency: string; cfg: CurrencyConfig }): SectionCost[] {
  const { work, currency, cfg } = input, unit = toBase(1, currency, cfg) || 1;
  const own = (v: unknown, r?: Row) => num(v) ? toBase(num(v), r?.currency || currency, cfg) / unit : 0;
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const rows = work.map(w => ({ key: rowKey(w), name: w.name, note: w.note, price: w.price, budget: 0, cost: 0, onOrder: 0, remaining: 0 }));
  const contractRows = rows.filter(r => r.key.startsWith('work:'));
  const rest = { key: 'none', name: NO_SECTION, price: 0, budget: 0, cost: 0, onOrder: 0, remaining: 0 };
  // With a single section there is nothing to choose between.
  const place = (name: string) => rows.find(r => same(r.name, name)) || (isUnnamed(name) ? rows[work.findIndex(w => w.unnamed)] : undefined) || (contractRows.length === 1 ? contractRows[0] : rest);
  const post = (field: 'budget' | 'cost' | 'onOrder', parts: { name: string; amount: number }[]) => { for (const p of parts) place(p.name)[field] += p.amount; };

  const budgets = countedBudgets(input.budgets, input.changeOrders);
  const main = budgets.filter(b => !b.changeOrderId), typed = num(input.project.budget);
  const quoted = input.quotedCost || [], quotedTotal = quoted.reduce((t, l) => t + l.total, 0);
  if (typed) post('budget', Math.abs(quotedTotal - typed) < 1 ? split({ items: quoted }, typed) : [{ name: '', amount: typed }]);
  else for (const b of main) {
    post('budget', split(b, own(b.originalBudget, b)));
    if (num(b.approvedVariations)) post('budget', [{ name: '', amount: own(b.approvedVariations, b) }]);
  }
  for (const b of budgets.filter(x => x.changeOrderId)) (rows.find(r => r.key === `var:${b.changeOrderId}`) || rest).budget += own(b.originalBudget, b);

  const orders = new Map(input.purchaseOrders.map(o => [String(o.id), o]));
  const bills = input.apBills.filter(recognisedBill), claims = input.expenses.filter(e => ['APPROVED', 'REIMBURSED'].includes(up(e.status)));
  const billed = new Map<string, number>();
  for (const b of bills) {
    post('cost', split(b, own(billCost(b), b), orders.get(String(b.purchaseOrderId || ''))));
    if (b.purchaseOrderId) billed.set(String(b.purchaseOrderId), (billed.get(String(b.purchaseOrderId)) || 0) + own(b.total, b));
  }
  for (const e of claims) post('cost', split(e, own(e.amount, e)));
  for (const t of input.timesheets.filter(x => ['APPROVED', 'POSTED'].includes(up(x.status)))) post('cost', split(t, own(t.labourCost, t)));
  const carried = new Set([...bills, ...claims].map(x => String(x.workOrderId || '')).filter(Boolean));
  for (const w of input.workOrders.filter(x => up(x.status) === 'COMPLETE' && !carried.has(String(x.id)))) post('cost', [{ name: '', amount: own(w.cost, w) }]);
  for (const o of input.purchaseOrders.filter(x => ['APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED'].includes(up(x.status))))
    post('onOrder', split(o, Math.max(0, own(o.amount, o) - (billed.get(String(o.id)) || 0))));

  return [...rows, ...(rest.budget || rest.cost || rest.onOrder ? [rest] : [])].map(r => {
    const budget = round2(r.budget), cost = round2(r.cost), onOrder = round2(r.onOrder);
    return { ...r, budget, cost, onOrder, remaining: round2(budget - cost - onOrder) };
  });
}

/* ---------- The job page ---------- */
export type ClaimSummary = { id: string; resource: string; title: string; number: string; date: string | null; dueDate: string | null; work: number | null; amount: number; status: string; kind: string; paid: number; replaced: boolean; editable: boolean; /** The work asked for, when less or more was certified. */ asked: number | null };
/** A draft claim is changed on the claim screen. An invoice made from a certificate repeats a claim that is already agreed. */
export const opensAsClaim = (resource: string, r: Row) => up(r.status) === 'DRAFT' && !!r.projectId && r.sourceResource !== 'paymentApps' && ['arInvoices', 'paymentApps'].includes(resource) && normaliseLines(r.items).some(isClaimLine);
const CERTIFIED_KEYS = ['workValue', 'variationsValue', 'previousCertified', 'grossCertified', 'retentionHeld', 'advanceRecoupment', 'netCertified'];
/** The next claim and the invoice are worked out from a claim's lines, so its totals cannot be typed over. Null when this edit leaves them alone. */
export function claimAmountsEdited(resource: string, prior: Row, input: Row): Record<string, string> | null {
  if (resource !== 'paymentApps' || !normaliseLines(prior.items).some(isClaimLine)) return null;
  const sums = (raw: unknown) => JSON.stringify(normaliseLines(raw).map(l => [l.source || '', l.section || '', l.total]));
  const changed = CERTIFIED_KEYS.filter(k => k in input && Math.abs(num(input[k]) - num(prior[k])) > 0.004);
  if ('items' in input && sums(input.items) !== sums(prior.items)) changed.push('items');
  if (!changed.length) return null;
  const how = up(prior.status) === 'SUBMITTED' ? 'Use “Certify a different amount” on this certificate, so the invoice and the next claim follow.'
    : up(prior.status) === 'DRAFT' ? 'Open this claim from the job’s Finances to change what is claimed.' : 'Return this certificate to draft, then change the claim from the job’s Finances.';
  return Object.fromEntries(changed.map(k => [k, how]));
}
export type JobFinance = {
  currency: string; work: WorkRow[]; claim: ClaimBasis; claimed: number; retention: Retention; costs: SectionCost[] | null; claims: ClaimSummary[];
  /** Approved time sheets that add nothing to the cost. */ uncosted: number;
  variations: { approved: number; count: number; waiting: number };
};
const TITLES: Record<string, string> = { DEPOSIT: 'Deposit', RETENTION: 'Retention release' };
export function claimSummaries(invoices: Row[], certificates: Row[]): ClaimSummary[] {
  const billed = new Set(invoices.filter(i => i.sourceResource === 'paymentApps' && up(i.status) !== 'VOID').map(i => String(i.sourceId)));
  const of = (r: Row, resource: string): ClaimSummary => {
    const claim = normaliseLines(r.items).some(isClaimLine), no = num(resource === 'paymentApps' ? r.certificateNo : r.claimNo);
    return {
      id: String(r.id), resource, number: String(r.number || ''), kind: String(r.kind || ''),
      title: resource === 'paymentApps' ? `${claim ? 'Claim' : 'Payment certificate'} ${no || ''}`.trim() : TITLES[r.kind] || (claim ? `Claim ${no || ''}`.trim() : String(r.name || r.title || 'Invoice')),
      date: r.invoiceDate || r.periodEnd || null, dueDate: r.dueDate || null, work: claim ? workClaimed(r) : null,
      amount: num(resource === 'paymentApps' ? r.netCertified : r.total ?? r.amount), status: up(r.status), paid: num(r.amountPaid), replaced: resource === 'paymentApps' && billed.has(String(r.id)), editable: opensAsClaim(resource, r),
      asked: resource === 'paymentApps' && num(r.claimedAmount) && Math.abs(num(r.claimedAmount) - workClaimed(r)) > 0.004 ? num(r.claimedAmount) : null,
    };
  };
  return [...invoices.map(r => of(r, 'arInvoices')), ...certificates.map(r => of(r, 'paymentApps')).filter(c => !c.replaced)]
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || b.number.localeCompare(a.number));
}
/** The priced document a job came from. A tender's lines are already the client's prices. */
export const pricedSource = (resource: unknown, row: Row | null | undefined): Row | null => !row ? null
  : resource === 'estimates' ? row : resource === 'bids' ? { ...row, total: row.bidValue, markup: 0, contingencyPct: 0 } : null;
export type FinanceInput = { project: Row; source?: Row | null; grouped: Record<string, Row[]>; cfg: CurrencyConfig; today: string; showCost: boolean; taxRate: number; editing?: string };
export function jobFinance({ project, source, grouped: g, cfg, today, showCost, taxRate, editing }: FinanceInput): JobFinance {
  const currency = up(project.currency || cfg.base);
  const contracts = g.contracts || [], changeOrders = g.changeOrders || [], invoices = g.arInvoices || [], certificates = g.paymentApps || [];
  const quote = source;
  const work = pricedWork(project, contracts, changeOrders, quote ? clientQuoteLines(quote, normaliseLines(quote.items), num(quote.total)) : []);
  const claim = claimBasis({ project, work, contracts, quotation: quote, invoices, certificates, currency, taxRate, editing });
  return {
    currency, work, claim, claimed: round2(claim.rows.reduce((t, r) => t + r.previous, 0)),
    retention: retentionState(project, contracts, invoices, certificates, today, quote),
    costs: showCost ? costBySection({ project, work, budgets: g.budgets || [], changeOrders, quotedCost: normaliseLines(quote?.items), purchaseOrders: g.purchaseOrders || [], apBills: g.apBills || [], expenses: g.expenses || [], timesheets: g.timesheets || [], workOrders: g.workOrders || [], currency, cfg }) : null,
    uncosted: showCost ? (g.timesheets || []).filter(isUncosted).length : 0,
    claims: claimSummaries(invoices, certificates),
    variations: { approved: sum(changeOrders.filter(approvedVariation), v => num(v.amount)), count: changeOrders.filter(approvedVariation).length, waiting: changeOrders.filter(v => ['SUBMITTED', 'UNDER_REVIEW'].includes(up(v.status))).length },
  };
}
