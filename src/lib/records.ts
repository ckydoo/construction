import {billOutstanding} from './payables';
/* Typed CRUD service over Supabase Postgres.
 * All queries use the caller's cookie-bound client, so RLS (0003_rbac.sql)
 * enforces org membership, enabled module, role, capability and portal scope.
 * Guard helpers in guard.ts are only a friendly pre-flight check. */
import { randomUUID } from 'node:crypto';
import { recordsClient, supabase, unwrap, dbError } from './supabase';
import { fetchAll } from './fetch';
import { type ResourceDef } from './resources';
import { validateFields } from './field-validation';
import { rowAllowed, scopePortal, type Scope } from './access';
import { portalRow } from './portal';
import { recordUsage, usageMessage } from './record-usage';
import { normaliseLines, financialTotalsPatch, withBillTotal, withNetPay, withOrderValue } from './financial';
import { projectLimitMessage } from './billing-limits';
import { impossibleEntries, recordInvariantErrors } from './record-invariants';
import { taxDefault } from './tax-settings';
import { listView, rowInView, viewFilter } from './list-views';
import { refusalReason } from './save-refusal';
import { syncExtraTime } from './extra-time';
import { duplicateBillWarning } from './duplicate-bill';
import { subcontractPaperWarning } from './papers-data';
import { labourCostWarning, withLabourCost, withPayBasis } from './labour-cost-data';
import { jobManagerRule, linkOwnStaffRecord } from './own-staff';

export type Row = Record<string, any> & { id:string; number?:string; title?:string; status?:string; projectId?:string; createdAt:string; updatedAt:string };

export const validate = validateFields;

/**
 * Task lifecycle rules, applied identically on create, edit, inline status
 * change, CSV import and retry: COMPLETE means progress 100% and an actual
 * finish date (today when missing); IN_PROGRESS records an actual start when
 * it is missing. Duration is derived from the planned dates when both are
 * set (inclusive days); otherwise it must be a whole number of days ≥ 1.
 * These are deliberate product decisions, enforced server-side.
 */
export function applyTaskLifecycle(resource: string, row: Record<string, any>): Record<string, any> {
  if (resource !== 'tasks') return row;
  const out = { ...row };
  const status = String(out.status || '').toUpperCase();
  const today = new Date().toISOString().slice(0, 10);
  const start = String(out.plannedStart || ''), end = String(out.plannedEnd || '');
  const validDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).valueOf());
  if (validDate(start) && validDate(end) && (out.duration == null || out.duration === '')) {
    // Duration derives from the planned dates when both are set and it was not
    // entered. An explicit contradictory duration is rejected by the invariant,
    // never silently overwritten.
    const days = Math.round((new Date(`${end}T00:00:00Z`).valueOf() - new Date(`${start}T00:00:00Z`).valueOf()) / 86400000) + 1;
    if (Number.isFinite(days) && days >= 1) out.duration = days;
  }
  if (status === 'COMPLETE') {
    out.progress = 100;
    if (!String(out.actualEnd || '').trim()) out.actualEnd = today;
  } else if (status === 'IN_PROGRESS') {
    if (!String(out.actualStart || '').trim()) out.actualStart = today;
  }
  return out;
}

export { fetchAll } from './fetch';

/** Registers whose saves also update another record in the database (20261228000000_linked_records.sql).
 * Its refusals are plain business text, so show them instead of a general error. */
const LINKED_SAVES = new Set(['goodsReceipts', 'payments', 'apBills', 'purchaseOrders']);
const linkedRefusal = (def: ResourceDef, error: any) => LINKED_SAVES.has(def.id) && error?.code === 'P0001'
  ? { ok:false as const, errors:{ _: String(error.message) }, status:409 as const } : null;

const unitName = (v: unknown) => {
  const u = String(v ?? '').trim().toLowerCase().replace(/^(m)2$/, '$1²').replace(/^(m)3$/, '$1³').replace(/(.{2,})s$/, '$1');
  return ({ tonne:'t', ton:'t', l:'litre', ltr:'litre', liter:'litre', metre:'m', meter:'m', no:'each', nr:'each', pc:'each', unit:'each', boxe:'box' } as Record<string,string>)[u] || u;
};
/** A delivery counted in one unit must not be added to stock kept in another. */
async function stockUnitErrors(orgId: string, items: unknown): Promise<Record<string,string>> {
  const lines = normaliseLines(items);
  const ids = Array.from(new Set(lines.map(l => l.stockItemId).filter((x): x is string => !!x)));
  if (!ids.length) return {};
  const sb = await supabase();
  const { data, error } = await sb.from('records').select('id,title,data').eq('organization_id', orgId).eq('resource', 'inventory').in('id', ids);
  if (error) dbError(error);
  // A person who may not see the stock register can still save; the database checks the item itself.
  for (const [i, l] of lines.entries()) {
    const item = (data || []).find(r => r.id === l.stockItemId), unit = item?.data?.unit;
    if (unit && l.unit && unitName(unit) !== unitName(l.unit))
      return { items: `Line ${i + 1}: ${item.title} is kept in ${unit}, but this line says ${l.unit}. Enter the quantity in ${unit}.` };
  }
  return {};
}

export async function validateRefs(orgId:string, def:ResourceDef, clean:Record<string,any>, prior?:Record<string,any>): Promise<Record<string,string>> {
  const errors:Record<string,string> = {};
  const refs = def.fields.filter(f => f.type==='ref' && f.ref && clean[f.key] !== null && clean[f.key] !== undefined && clean[f.key] !== '');
  const sb = await supabase();
  await Promise.all(refs.map(async f => {
    const { data } = await sb.from('records').select('id,project_id,status,data')
      .eq('organization_id', orgId).eq('resource', f.ref!)
      .eq('id', String(clean[f.key])).is('deleted_at', null).maybeSingle();
    // Many roles cannot open staff records. A person already named on the record stays as they are.
    if (!data && f.ref === 'employees' && prior && String(prior[f.key] ?? '') === String(clean[f.key])) return;
    if (!data) errors[f.key] = `${f.label} must link to an existing ${f.ref} record`;
    else if(def.id==='apBills'&&['purchaseOrderId','goodsReceiptId','contractId'].includes(f.key)){
      if(clean.projectId&&data.project_id&&clean.projectId!==data.project_id)errors[f.key]='The linked record belongs to another job.';
      if(f.key==='contractId'&&data.data?.kind!=='Subcontract')errors[f.key]='Choose a subcontract. A client’s contract cannot be billed to you.';
      if(clean.vendorId&&data.data?.vendorId&&clean.vendorId!==data.data.vendorId)errors[f.key]='The linked record uses another supplier.';
      if(f.key==='goodsReceiptId'&&clean.purchaseOrderId&&data.data?.purchaseOrderId&&clean.purchaseOrderId!==data.data.purchaseOrderId)errors[f.key]='The delivery note belongs to another purchase order.';
    }
    // Claims already on the job can still be approved and paid after it closes.
    else if(def.id==='expenses'&&f.key==='projectId'&&data.status==='CLOSED'&&prior?.projectId!==clean.projectId)errors.projectId='This job is closed. Reopen it first, or choose another job.';
    // The cost must land on one job only, or it would be counted on both.
    else if(f.key==='workOrderId'&&data.project_id&&clean.projectId!==data.project_id)errors[f.key]='This repair belongs to another job. Choose the same job for both.';
  }));
  if(def.id==='goodsReceipts')Object.assign(errors,await stockUnitErrors(orgId,clean.items));
  return errors;
}

export function toRow(rec: any): Row {
  const data: Record<string,any> = (rec.data && typeof rec.data === 'object') ? rec.data : {};
  return { ...withOrderValue(rec.resource, data), ...(rec.resource==='apBills'?{outstanding:billOutstanding({...data,status:rec.status})}:{}), id:rec.id, number:rec.number || undefined, title:rec.title || undefined,
    status:rec.status || undefined, projectId:rec.project_id || undefined,
    createdAt:rec.created_at, updatedAt:rec.updated_at };
}

async function nextNumber(orgId: string, def: ResourceDef): Promise<string> {
  const sb = await supabase();
  const { data, error } = await sb.rpc('app_next_number', { p_org: orgId, p_resource: def.id, p_prefix: def.prefix });
  if (error) dbError(error);
  return String(data);
}

export async function logActivity(orgId:string, userId:string|undefined, actor:string, action:string, resource:string|undefined, detail:string) {
  try {
    const sb = await supabase();
    await sb.rpc('app_log_activity', { p_org: orgId, p_actor: actor, p_action: action, p_resource: resource || null, p_detail: detail });
  } catch { /* auditing must never break the business operation */ }
}

export async function notify(orgId: string, title: string, body: string, kind = 'INFO', href: string | null = null) {
  try {
    const sb = await supabase();
    await sb.rpc('app_notify', { p_org: orgId, p_title: title, p_body: body, p_kind: kind, p_href: href });
  } catch { /* noop */ }
}

export type ListParams = { view?:string; q?:string; status?:string; projectId?:string; page?:number; pageSize?:number; sort?:string; dir?:'asc'|'desc'; all?:boolean };

/** PostgREST `or`/`ilike` syntax uses commas, parens and wildcards as control characters. */
function safeLike(input:string){
  return input.replace(/[,()%*\\'"]/g,' ').replace(/\s+/g,' ').trim().slice(0,80);
}
/** One trigram-indexed column holds title, number and every data value. */
export function searchOr(needle:string){
  const like=safeLike(needle);
  return like ? `search_text.ilike.*${like}*` : '';
}
const DB_SORT:Record<string,string> = {
  id:'id', createdAt:'created_at', updatedAt:'updated_at', title:'title',
  status:'status', number:'number', projectId:'project_id',
};

export async function listRecords(orgId:string, def:ResourceDef, p:ListParams, scope?:Scope) {
  const pageSize = Math.min(Math.max(Number(p.pageSize)||25, 1), 500);
  const page = Math.max(Number(p.page)||1, 1);
  const q = (p.q || '').trim();
  const sortKey = p.sort || 'createdAt';
  const dbSort = DB_SORT[sortKey];
  // Fast path: push filter, search, ordering, count and the page window into
  // Postgres. RLS applies to the cookie-bound client; the JS scope check is
  // kept as defence in depth on the returned page.
  // Outside logins skip it: the page and total must not count rows they may not see.
  const portal = scopePortal(scope);
  const today = new Date().toISOString().slice(0, 10);
  const view = p.view ? listView(def.id, p.view) : undefined;
  const serverPage = !p.all && !!dbSort && !portal;
  if (serverPage) {
    const sb = await supabase();
    let query = sb.from('records').select('*', { count:'exact' })
      .eq('organization_id', orgId).eq('resource', def.id).is('deleted_at', null);
    if (p.status && p.status !== 'ALL') query = query.eq('status', p.status);
    if (p.projectId && p.projectId !== 'ALL') query = query.eq('project_id', p.projectId);
    if (view) query = query.or(viewFilter(def.id, view, today));
    const or = searchOr(q);
    if (or) query = query.or(or);
    query = query.order(dbSort, { ascending: p.dir === 'asc', nullsFirst:false })
      .order('id', { ascending:true })
      .range((page-1)*pageSize, page*pageSize-1);
    const { data, error, count } = await query;
    if (error) dbError(error);
    const rows = (data||[]).map(toRow).filter(r => !scope?.kind || rowAllowed(scope, def.id, r));
    const total = count ?? rows.length;
    return { rows, total, page, pageSize, pages:Math.max(1,Math.ceil(total/pageSize)) };
  }
  // Fallback: JSON-field sorting, CSV / full export and exact portal scoping.
  const recs = await fetchAll('records', x => {
    let y = x.eq('organization_id', orgId).eq('resource', def.id).is('deleted_at', null);
    if (p.status && p.status !== 'ALL') y = y.eq('status', p.status);
    if (p.projectId && p.projectId !== 'ALL') y = y.eq('project_id', p.projectId);
    return y;
  }, '*', await recordsClient(orgId, portal));
  let rows = recs.map(toRow);
  if (scope?.kind) rows = rows.filter(r => rowAllowed(scope, def.id, r)).map(r => portalRow(portal, def.id, r));
  if (view) rows = rows.filter(r => rowInView(def.id, r, view, today));
  const needle = q.toLowerCase();
  if (needle) rows = rows.filter(r => `${r.title || ''} ${r.number || ''} ${JSON.stringify(r)}`.toLowerCase().includes(needle));
  if (sortKey && !DB_SORT[sortKey]) {
    rows.sort((a,b)=>{
      const av=a[sortKey], bv=b[sortKey];
      if (typeof av==='number' && typeof bv==='number') return p.dir==='asc'?av-bv:bv-av;
      return p.dir==='asc'?String(av??'').localeCompare(String(bv??'')):String(bv??'').localeCompare(String(av??''));
    });
  } else {
    const key = sortKey;
    rows.sort((a,b)=>{
      const av=String(a[key]??''), bv=String(b[key]??'');
      return p.dir==='asc' ? av.localeCompare(bv) : bv.localeCompare(av);
    });
  }
  const total = rows.length;
  const window = p.all ? rows : rows.slice((page-1)*pageSize, page*pageSize);
  return { rows: window, total, page, pageSize, pages:Math.max(1,Math.ceil(total/pageSize)) };
}

export async function getRecord(orgId:string, resourceId:string, id:string, scope?:Scope) {
  const sb = await recordsClient(orgId, scopePortal(scope));
  const { data: rec, error } = await sb.from('records').select('*')
    .eq('organization_id', orgId).eq('resource', resourceId).eq('id', id)
    .is('deleted_at', null).maybeSingle();
  if (error) dbError(error);
  if (!rec) return null;
  const row = toRow(rec);
  if (scope?.kind && !rowAllowed(scope, resourceId, row)) return null;
  return portalRow(scopePortal(scope), resourceId, row);
}

export async function refOptions(orgId:string, def:ResourceDef, limit=300, scope?:Scope, q?:string, ids?:string[], filters?:{ clientId?:string; currency?:string; issued?:boolean }) {
  const sb = await recordsClient(orgId, scopePortal(scope));
  const cap = Math.min(Math.max(Number(limit)||300, 1), 500);
  let query = sb.from('records').select('id,title,number,data,project_id')
    .eq('organization_id', orgId).eq('resource', def.id).is('deleted_at', null);
  if (ids && ids.length) {
    query = query.in('id', ids.slice(0, 500));
  } else {
    const or = searchOr(q || '');
    if (or) query = query.or(or);
    query = query.order('title', { ascending:true }).order('id', { ascending:true }).range(0, cap-1);
  }
  const { data:recs, error } = await query;
  if (error) dbError(error);
  let rows = (recs||[]).map(r => ({ value:r.id, label:r.title || r.number || r.id,
    _row:{ id:r.id, ...(r.data||{}), projectId:r.project_id } }));
  if (scope?.kind) rows = rows.filter(r => rowAllowed(scope, def.id, r._row));
  if (filters?.clientId) rows = rows.filter(r => String(r._row.clientId || '') === filters.clientId);
  if (filters?.currency) rows = rows.filter(r => String(r._row.currency || '').toUpperCase() === filters.currency!.toUpperCase());
  if (filters?.issued) rows = rows.filter(r => {
    const status = String(r._row.status || '').toUpperCase();
    if (['DRAFT', 'VOID', 'PAID'].includes(status)) return false;
    let outstanding = 0;
    try { outstanding = Number(r._row.total || 0) - Number(r._row.amountPaid || 0); } catch { outstanding = 0; }
    return outstanding > 0.004;
  });
  return rows.map(r => ({ value:r.value, label:r.label }));
}

/** Resolve a missing invoice client from an accessible project, never from a
 * different tenant. A missing or inaccessible relationship remains a validation
 * error; it must not turn into an unchecked issued invoice. */
async function deriveInvoiceClient(orgId: string, def: ResourceDef, input: Record<string, any>) {
  if (def.id !== 'arInvoices' || input.clientId || !input.projectId ||
      !['ISSUED','OVERDUE','PAID','PARTIALLY_PAID'].includes(String(input.status || '').toUpperCase())) return input;
  const sb = await supabase();
  const { data, error } = await sb.from('records').select('data').eq('organization_id', orgId)
    .eq('resource', 'projects').eq('id', String(input.projectId)).is('deleted_at', null).maybeSingle();
  if (error) dbError(error);
  const clientId = data?.data?.clientId;
  return clientId ? { ...input, clientId } : input;
}

/** Only the client's own signed link writes their answer to a variation. Staff can clear it, never fill it in. */
const CLIENT_ANSWER = ['clientDecision', 'clientDecisionBy', 'clientDecisionAt', 'clientNote'];
const withoutClientAnswer = (def:ResourceDef, input:Record<string,any>) => def.id !== 'changeOrders' ? input
  : Object.fromEntries(Object.entries(input).filter(([k, v]) => !CLIENT_ANSWER.includes(k) || v === '' || v === null));

export async function createRecord(orgId:string, userId:string|undefined, actor:string, def:ResourceDef, input:Record<string,any>, limits?:{users?:number;projects?:number;storageMb?:number}, tax?:unknown, creationId?:string) {
  input = withoutClientAnswer(def, input);
  // Apply workspace defaults on the server too, including API and CSV imports.
  // Explicit transaction rates remain attached to that transaction.
  if (['arInvoices','purchaseOrders'].includes(def.id) && (input.vatPct === undefined || input.vatPct === null || input.vatPct === '')) {
    input = { ...input, vatPct: taxDefault(tax) };
  }
  if (def.id === 'arInvoices' && input.amountPaid != null && input.amountPaid !== '' && (!Number.isFinite(Number(input.amountPaid)) || Number(input.amountPaid) !== 0)) return { ok:false as const, errors:{ amountPaid:'Paid amount cannot be set without payment reconciliation.' } };
  const limitMessage = await projectLimitMessage(orgId, def.id, limits);
  if (limitMessage) return { ok:false as const, errors:{ _: limitMessage }, status:402 as const };
  // Staff may only add a job they will manage themselves; owners and admins may name anyone.
  const manager = def.id === 'projects' ? await jobManagerRule(orgId) : null;
  if (manager) {
    if (!manager.allowed) return { ok:false as const, errors:{ _:'Your role cannot add a new job. Ask the owner or a job manager to add it.' }, status:403 as const };
    if (input.manager && input.manager !== manager.employeeId) return { ok:false as const, errors:{ manager:'You can only add a job that you manage. Leave the job manager empty, or ask the owner to add it.' } };
    input = { ...input, manager: null };
  }
  const lifecyclePrepared = applyTaskLifecycle(def.id, await deriveInvoiceClient(orgId, def, input));
  const prepared = await withLabourCost(orgId, def.id, await withPayBasis(orgId, def.id, lifecyclePrepared, null), null);
  const v = validate(def, withNetPay(def.id, withBillTotal(def.id, { ...prepared, ...financialTotalsPatch(def.id, prepared, normaliseLines(prepared.items)) })));
  const invariantErrors = { ...recordInvariantErrors(def.id, { ...v.clean, status: v.clean.status || def.statusOptions?.[0] || null }), ...impossibleEntries(def.id, v.clean) };
  const refErrors = v.ok && !Object.keys(invariantErrors).length ? await validateRefs(orgId, def, v.clean) : {};
  if (!v.ok || Object.keys(refErrors).length || Object.keys(invariantErrors).length) return { ok:false as const, errors:{ ...v.errors, ...refErrors, ...invariantErrors } };
  if (manager) {
    const employeeId = manager.employeeId || await linkOwnStaffRecord(orgId, userId, actor);
    if (!employeeId) return { ok:false as const, errors:{ _:'Your login is not linked to a staff record yet. Ask the owner to link it under Users & roles.' }, status:403 as const };
    v.clean.manager = employeeId;
  }
  const number = await nextNumber(orgId, def);
  const status = v.clean.status || def.statusOptions?.[0] || null;
  const projectId = v.clean.projectId || null;
  const title = String(v.clean[def.titleKey] || number);
  const clean: Record<string,any> = { ...v.clean, number, status, projectId };
  for (const f of def.fields) if (f.readOnly) clean[f.key] = null;

  const sb = await supabase();
  const { data: rec, error } = await sb.from('records').insert({
    id: creationId || randomUUID(), organization_id: orgId, resource: def.id, number, title,
    status, project_id: projectId, data: clean, created_by_id: userId || null,
  }).select('*').single();
  if (error?.code === '23514' && def.id === 'estimates') return { ok:false as const, errors:{ _: error.message }, status:422 as const };
  const refused = linkedRefusal(def, error);
  if (refused) return refused;
  if (error) dbError(error);
  await logActivity(orgId, userId, actor, 'CREATE', def.id, `Created ${def.singular.toLowerCase()} “${title}” (${number})`);
  const row = toRow(rec);
  return { ok:true as const, row, warning: labourCostWarning(def.id, row) || await duplicateBillWarning(orgId, def.id, row) || await subcontractPaperWarning(orgId, def.id, row) };
}

export async function updateRecord(orgId:string, userId:string|undefined, actor:string, def:ResourceDef, id:string, input:Record<string,any>, opts?:{ expectedStatus?:string; expectedUpdatedAt?:string }) {
  input = withoutClientAnswer(def, input);
  const sb = await supabase();
  const { data: existing } = await sb.from('records').select('*')
    .eq('id', id).eq('organization_id', orgId).eq('resource', def.id)
    .is('deleted_at', null).maybeSingle();
  if (!existing) return { ok:false as const, errors:{ _:'Record not found' } };
  if(opts?.expectedUpdatedAt && existing.updated_at!==opts.expectedUpdatedAt)return {ok:false as const,errors:{_:'This record changed since review. Prepare a new proposal.'},status:409 as const};
  // Optional optimistic concurrency for approval actions: a second approver
  // cannot silently overwrite a decision that landed while they were reading.
  const expected = opts?.expectedStatus;
  if (expected && String(existing.status || '') !== expected) {
    return { ok:false as const, errors:{ _:'This record has already been actioned. Refresh My work.' }, status:409 as const };
  }
  // The indexed status is authoritative. Legacy JSON may omit it or contain
  // a stale value; an unrelated PATCH must not reset a submitted row to draft.
  const prior: Record<string,any> = {
    ...((existing.data && typeof existing.data === 'object') ? existing.data : {}),
    status: existing.status,
  };
  if (def.id === 'arInvoices' && Object.prototype.hasOwnProperty.call(input,'amountPaid') && input.amountPaid != null && input.amountPaid !== '' && (!Number.isFinite(Number(input.amountPaid)) || Number(input.amountPaid) !== Number(prior.amountPaid || 0))) return { ok:false as const, errors:{ amountPaid:'Paid amount cannot be changed without payment reconciliation.' } };
  // PATCH semantics: only supplied keys change; all other fields are preserved.
  // When the structured line editor is used, derive net/VAT/total from its rows;
  // older records with no structured lines keep their stored amounts.
  const suppliedLines = normaliseLines(input.items);
  const derived = suppliedLines.length ? financialTotalsPatch(def.id, { ...prior, ...input }, suppliedLines) : {};
  const prepared = await withLabourCost(orgId, def.id, await withPayBasis(orgId, def.id, applyTaskLifecycle(def.id, await deriveInvoiceClient(orgId, def, { ...prior, ...input, ...derived })), prior), prior);
  const v = validate(def, withNetPay(def.id, withBillTotal(def.id, prepared), input));
  const invariantErrors = recordInvariantErrors(def.id, { ...v.clean, status: v.clean.status || def.statusOptions?.[0] || null }, existing.status);
  Object.assign(invariantErrors, impossibleEntries(def.id, v.clean, prior));
  const refErrors = v.ok && !Object.keys(invariantErrors).length ? await validateRefs(orgId, def, v.clean, prior) : {};
  // Moving a repair off a job while its bill stays there would count the cost on both.
  if (def.id === 'workOrders' && (v.clean.projectId || null) !== (existing.project_id || null)) {
    const { count, error } = await sb.from('records').select('id', { count:'exact', head:true }).eq('organization_id', orgId)
      .in('resource', ['apBills','expenses']).is('deleted_at', null).eq('data->>workOrderId', id);
    if (error) dbError(error);
    if (count) refErrors.projectId = 'A supplier bill or expense claim is linked to this repair. Remove that link before changing the job.';
  }
  if (!v.ok || Object.keys(refErrors).length || Object.keys(invariantErrors).length) return { ok:false as const, errors:{ ...v.errors, ...refErrors, ...invariantErrors } };
  const status = v.clean.status || def.statusOptions?.[0] || null;
  const projectId = v.clean.projectId || null;
  const title = String(v.clean[def.titleKey] || existing.title || existing.number);
  const clean: Record<string,any> = { ...v.clean, number:existing.number, status, projectId };
  for (const f of def.fields) if (f.readOnly) clean[f.key] = prior[f.key] ?? null;

  let query = sb.from('records')
    .update({ title, status, project_id: projectId, data: clean })
    .eq('id', id).eq('organization_id', orgId).eq('resource', def.id).eq('updated_at', existing.updated_at);
  if (expected) query = query.eq('status', expected);
  const { data: rec, error } = await query.select('*').maybeSingle();
  if (error) {
    // The database trigger is the authority for approval locks and workflow
    // order. Its messages are safe, deliberate business text — surface them
    // as a 409 conflict instead of a generic 500.
    if (error.code === '23514' && def.id === 'estimates')
      return { ok:false as const, errors:{ _: error.message }, status:422 as const };
    if (error.code === 'P0001' && ['timesheets','changeOrders'].includes(def.id))
      return { ok:false as const, errors:{ _: refusalReason(error.message) || 'This approval action is not allowed right now.' }, status:409 as const };
    const refused = linkedRefusal(def, error);
    if (refused) return refused;
    dbError(error);
  }
  if (!rec) return { ok:false as const, errors:{ _:'This record changed while you were editing. Refresh and try again.' }, status:409 as const };
  await logActivity(orgId, userId, actor, 'UPDATE', def.id, `Updated ${def.singular.toLowerCase()} “${title}” (${existing.number})`);
  const row = toRow(rec);
  const time = def.id === 'changeOrders' ? await syncExtraTime(orgId, row, existing.status, row.status) : {};
  if (time.log) await logActivity(orgId, userId, actor, 'UPDATE', 'projects', time.log);
  return { ok:true as const, row, warning: time.warning || labourCostWarning(def.id, row) || await duplicateBillWarning(orgId, def.id, row) || await subcontractPaperWarning(orgId, def.id, row) };
}

/** The database refuses to delete invoices, receipts and approvals that others rely on. */
const LOCKED_DELETE = 'This record is locked because payments or an approval depend on it. Reverse those first.';

export async function deleteRecord(orgId:string, userId:string|undefined, actor:string, def:ResourceDef, id:string, expectedUpdatedAt?:string, undo=false) {
  const sb = await supabase();
  const { data: rec } = await sb.from('records').select('id,title,number,updated_at')
    .eq('id', id).eq('organization_id', orgId).eq('resource', def.id).is('deleted_at', null).maybeSingle();
  if (!rec) return { ok:false as const, error:'Record not found' };
  if(expectedUpdatedAt && rec.updated_at!==expectedUpdatedAt)return {ok:false as const,error:'This record changed since review. Prepare a new proposal.'};
  // `undo` rolls back a record made a moment ago, so there is nothing to protect.
  const usage = undo ? [] : await recordUsage(orgId, def.id, id);
  if (usage.length) return { ok:false as const, status:409 as const, error:usageMessage('This record', usage) };
  let deletion=sb.from('records').update({deleted_at:new Date().toISOString()}).eq('id',id).eq('organization_id',orgId).eq('resource',def.id).is('deleted_at',null);
  if(expectedUpdatedAt)deletion=deletion.eq('updated_at',expectedUpdatedAt);
  const {data:deleted,error}=await deletion.select('id').maybeSingle();
  if(error?.code==='P0001')return {ok:false as const,status:409 as const,error:LOCKED_DELETE};
  if(error)dbError(error);
  if(!deleted)return {ok:false as const,error:'The record changed or is no longer available. Nothing was deleted.'};
  await logActivity(orgId, userId, actor, 'DELETE', def.id, `Deleted ${def.singular.toLowerCase()} “${rec.title}” (${rec.number})`);
  return { ok:true as const };
}

export async function deleteMany(orgId:string, userId:string|undefined, actor:string, def:ResourceDef, ids:string[]) {
  const sb = await supabase();
  const wanted = Array.from(new Set(ids.map(String))).slice(0, 500);
  const { data: found, error: findError } = await sb.from('records').select('id,title,number')
    .in('id', wanted).eq('organization_id', orgId).eq('resource', def.id).is('deleted_at', null);
  if (findError) dbError(findError);
  const rows = found || [];
  // All or nothing: one record still in use stops the whole selection.
  for (let i = 0; i < rows.length; i += 10) {
    const batch = rows.slice(i, i + 10);
    const used = await Promise.all(batch.map(r => recordUsage(orgId, def.id, r.id, wanted)));
    const at = used.findIndex(u => u.length);
    if (at >= 0) return { ok:false as const, status:409 as const, error:`Nothing was deleted. ${usageMessage(String(batch[at].number || 'One of them'), used[at])}` };
  }
  const { data, error } = await sb.from('records').update({ deleted_at: new Date().toISOString() })
    .in('id', rows.map(r => r.id)).eq('organization_id', orgId).eq('resource', def.id)
    .is('deleted_at', null).select('id');
  if (error?.code === 'P0001') return { ok:false as const, status:409 as const, error:`Nothing was deleted. ${LOCKED_DELETE}` };
  if (error) dbError(error);
  await logActivity(orgId, userId, actor, 'DELETE', def.id, `Deleted ${data?.length || 0} ${def.label.toLowerCase()}`);
  return { ok:true as const, count: data?.length || 0 };
}

export async function listDeleted(orgId:string, resources:string[], scope?:Scope) {
  if (!resources.length) return [];
  const sb = await supabase();
  const { data, error } = await sb.from('records').select('*').eq('organization_id', orgId).in('resource', resources)
    .not('deleted_at', 'is', null).order('deleted_at', { ascending:false }).limit(200);
  if (error) dbError(error);
  return (data || []).filter(r => !scope?.kind || rowAllowed(scope, r.resource, toRow(r)))
    .map(r => ({ id:r.id as string, resource:r.resource as string, title:String(r.title || r.number || ''), number:String(r.number || ''), deletedAt:r.deleted_at as string }));
}

export async function restoreRecord(orgId:string, userId:string|undefined, actor:string, def:ResourceDef, id:string, scope?:Scope, limits?:{projects?:number}) {
  const sb = await supabase();
  const { data: rec, error: findError } = await sb.from('records').select('*')
    .eq('id', id).eq('organization_id', orgId).eq('resource', def.id).not('deleted_at', 'is', null).maybeSingle();
  if (findError) dbError(findError);
  if (!rec || (scope?.kind && !rowAllowed(scope, def.id, toRow(rec)))) return { ok:false as const, status:404 as const, error:'This record is no longer in the deleted list.' };
  const limitMessage = await projectLimitMessage(orgId, def.id, limits);
  if (limitMessage) return { ok:false as const, status:402 as const, error:limitMessage };
  // Bringing back an invoice whose client is still deleted would only move the damage.
  const missing = Object.keys(await validateRefs(orgId, def, rec.data || {}));
  if (missing.length) {
    const names = missing.map(k => def.fields.find(f => f.key === k)?.label || k).join(', ');
    return { ok:false as const, status:409 as const, error:`Please restore the linked record first: ${names}.` };
  }
  const { data: back, error } = await sb.from('records').update({ deleted_at:null })
    .eq('id', id).eq('organization_id', orgId).eq('resource', def.id).not('deleted_at', 'is', null).select('id').maybeSingle();
  if (error && ['P0001','23505','23514'].includes(String(error.code))) return { ok:false as const, status:409 as const, error:error.message };
  if (error) dbError(error);
  if (!back) return { ok:false as const, status:404 as const, error:'This record is no longer in the deleted list.' };
  await logActivity(orgId, userId, actor, 'UPDATE', def.id, `Restored ${def.singular.toLowerCase()} “${rec.title}” (${rec.number})`);
  return { ok:true as const, row:toRow(rec) };
}

export async function statsFor(orgId:string) {
  const sb = await supabase();
  const [all, audit, notifications] = await Promise.all([
    fetchAll('records', q => q.eq('organization_id', orgId).is('deleted_at', null), 'resource,status,project_id,data'),
    unwrap(await sb.from('audit_logs').select('*').eq('organization_id', orgId).order('created_at', { ascending:false }).limit(12)) || [],
    unwrap(await sb.from('notifications').select('*').eq('organization_id', orgId).order('created_at', { ascending:false }).limit(30)) || [],
  ]);
  const amounts: Record<string,number> = {};
  const statusCounts: Record<string,number> = {};
  for (const r of all) {
    const d:any = r.data || {};
    const val = Number(d.contractValue ?? d.total ?? d.amount ?? d.netCertified ?? d.bidValue ?? d.value ?? 0);
    if (val) amounts[r.resource] = (amounts[r.resource]||0)+val;
    const key = `${r.resource}:${r.status||'NONE'}`; statusCounts[key]=(statusCounts[key]||0)+1;
  }
  return { totalRecords:all.length, amounts, statusCounts, audit, notifications };
}
