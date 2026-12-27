import { parseSource } from '@/lib/boq';
import { fileDocs } from '@/lib/doc-store';
import { quoteAwardErrors, quoteAwardScope, quoteAwardSourceIssues } from '@/lib/quote-award';
/* "Convert to…" — the continuous commercial flow.
 *
 * GET  returns the 9-stage chain for this record, which stages are already
 *      done, and the conversion steps available from this record (with a
 *      preview of the fields that will be copied).
 * POST creates the next record(s) from the declarative rules in conversions.ts.
 *
 * Both verbs honour the same module switches, role permissions, capabilities,
 * billing write gate, org row scope and soft-delete rules as ordinary records.
 */
import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { getResource, RESOURCE_MAP } from '@/lib/resources';
import { getRecord, createRecord, updateRecord, deleteRecord, logActivity } from '@/lib/records';
import { readGuard, writeGuard, capabilityGuard, billingGuard } from '@/lib/guard';
import { visibleConversionResource, workspaceConversionRule, conversionBlockReason } from '@/lib/conversion-visibility';
import { buildScope } from '@/lib/access';
import { fetchAll } from '@/lib/fetch';
import { CHAIN_STAGES, CHAIN_RESOURCE_IDS } from '@/lib/conversion-chain';
import {
  CONVERSION_RULES, buildContext, buildPreview, describePatch, provenance,
  acceptedBudget, depositInvoice, proposedEstimateCost, type ConversionRule,
} from '@/lib/conversions';
import { resourceFullyEnabled } from '@/lib/module-visibility';
import { canReviewJobBudget } from '@/lib/job-budget';
import { initialBudgetId } from '@/lib/initial-budget';
import { allocatedReceiptsForInvoices } from '@/lib/receipt-attribution';

type Ctx = { params: Promise<{ org: string; resource: string; id: string }> };
type ChainRow = {
  id: string; resource: string; number?: string; title?: string; status?: string;
  projectId?: string; sourceId?: string; sourceResource?: string; sourceNumber?: string;
  sourceLabel?: string;
};

const deny = (message: string, status = 403) => NextResponse.json({ error: message }, { status });

function hrefFor(org: string, r: { id: string; resource: string }) {
  return r.resource === 'projects'
    ? `/${org}/projects/${encodeURIComponent(r.id)}`
    : `/${org}/m/${r.resource}?open=${encodeURIComponent(r.id)}`;
}

function ruleAvailable(a: NonNullable<Awaited<ReturnType<typeof apiAuth>>>, rule: ConversionRule) {
  const targets = [rule.to, ...(rule.also || []).map(x => x.resource)];
  return targets.every(t => visibleConversionResource(a.config, a.role, t));
}

async function chainRows(orgId: string): Promise<ChainRow[]> {
  const recs = await fetchAll('records', q => q
    .eq('organization_id', orgId).is('deleted_at', null)
    .in('resource', CHAIN_RESOURCE_IDS),
  'id,resource,number,title,status,data,project_id');
  return (recs || []).map(r => {
    const d = (r.data && typeof r.data === 'object') ? r.data : {};
    return {
      id: r.id, resource: r.resource, number: r.number || d.number,
      title: r.title || d.name || d.title || d.subject, status: r.status || d.status,
      projectId: r.project_id || d.projectId,
      sourceId: d.sourceId, sourceResource: d.sourceResource,
      sourceNumber: d.sourceNumber, sourceLabel: d.sourceLabel,
    };
  });
}

/** Walk up the provenance links to the first record of this job, then walk
 *  down again so a quote, a certificate or a receipt all show the same chain. */
function buildChain(current: ChainRow, all: ChainRow[], receiptByInvoice: Map<string, { receiptId: string; amount: number }[]>) {
  const byId = new Map<string, ChainRow>(all.map(r => [r.id, r]));
  if (!byId.has(current.id)) byId.set(current.id, current);
  const children = new Map<string, ChainRow[]>();
  for (const r of all) {
    if (!r.sourceId) continue;
    const list = children.get(r.sourceId) || [];
    list.push(r);
    children.set(r.sourceId, list);
  }
  let root = byId.get(current.id)!;
  const seen = new Set<string>();
  while (root.sourceId && byId.has(root.sourceId) && !seen.has(root.id) && seen.size < 12) {
    seen.add(root.id);
    root = byId.get(root.sourceId)!;
  }
  const family = new Map<string, ChainRow>([[root.id, root]]);
  const queue = [root.id];
  let hops = 0;
  while (queue.length && hops++ < 100) {
    const parent = queue.shift()!;
    for (const child of children.get(parent) || []) {
      if (!family.has(child.id)) { family.set(child.id, child); queue.push(child.id); }
    }
  }
  if (!family.has(current.id)) family.set(current.id, current);
  const rows = Array.from(family.values());
  return CHAIN_STAGES.map(stage => {
    let match = rows.find(r => r.resource === stage.id && r.id === current.id)
      || rows.find(r => r.resource === stage.id);
    if (!match && stage.id === 'payments') {
      // Invoices are settled by allocated receipts, not by the conversion flow.
      // A non-reversed allocation to any invoice in this job completes the stage.
      const hit = rows.map(r => (r.resource === 'arInvoices' ? receiptByInvoice.get(r.id) : undefined)).find(list => list?.length);
      if (hit?.length) {
        const receiptId = hit[0].receiptId;
        const receiptRow = all.find(r => r.resource === 'payments' && r.id === receiptId);
        match = { id: receiptId, resource: 'payments', number: receiptRow?.number, title: receiptRow?.title, status: receiptRow?.status };
      }
    }
    const state = match?.id === current.id ? 'current' : match ? 'done' : stage.optional ? 'skipped' : 'todo';
    return {
      id: stage.id, label: stage.label, short: stage.short, singular: stage.singular,
      icon: stage.icon, optional: !!stage.optional, state,
      record: match ? { id: match.id, number: match.number, title: match.title, status: match.status } : null,
    };
  });
}

export async function GET(_req: Request, { params }: Ctx) {
  const { org, resource, id } = await params;
  const a = await apiAuth(org);
  const def = getResource(resource);
  if (!a || !def) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const g = readGuard(a.config, a.role, resource);
  if (g) return g;
  const scope = await buildScope(a);
  const src = await getRecord(a.orgId, resource, id, scope);
  if (!src) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const all = await chainRows(a.orgId);
  const receiptByInvoice = await allocatedReceiptsForInvoices(a.orgId);
  const current: ChainRow = {
    id, resource, number: src.number, title: src.title || src.name || src.subject,
    status: src.status, projectId: src.projectId,
    sourceId: src.sourceId, sourceResource: src.sourceResource,
    sourceNumber: src.sourceNumber, sourceLabel: src.sourceLabel,
  };
  const children = all.filter(r => r.sourceId === id && r.sourceResource === resource);
  const ctx = buildContext(a.config.tax);
  const sourceRow = { ...src, id, resource, title: src.title || src.name || src.subject };

  const options = CONVERSION_RULES
    // Receipt creation and invoice settlement are not yet atomic. Do not
    // advertise this conversion until allocation and reconciliation exist.
    .filter(r => r.id !== 'invoice-to-receipt')
    .map(r => workspaceConversionRule(r, a.config))
    .filter(r => r.from === resource && ruleAvailable(a, r) && (!r.when || r.when(src)))
    .map(r => {
      const existing = children.find(c => c.resource === r.to);
      return {
        blockedReason: existing ? null : conversionBlockReason(a.role,r,a.billing,a.temporaryPassword),
        awardIssues: r.id === 'quote-to-job' && !existing ? quoteAwardSourceIssues(src) : [],
        id: r.id,
        to: r.to,
        label: r.label,
        hint: r.hint,
        icon: r.icon,
        creates: [RESOURCE_MAP[r.to]?.singular || r.to,
          ...(r.also || []).map(x => RESOURCE_MAP[x.resource]?.singular || x.resource)],
        preview: buildPreview(r.to, r.build(sourceRow, ctx), a.config.tax),
        also: (r.also || []).map(x => x.label),
        sourcePatch: r.sourcePatch ? describePatch(resource, r.sourcePatch(sourceRow)) : null,
        existing: existing ? {
          id: existing.id, number: existing.number, title: existing.title,
          href: hrefFor(org, existing),
        } : null,
      };
    });

  const chain = buildChain(current, all, receiptByInvoice).filter(stage => visibleConversionResource(a.config,a.role,stage.id));
  // A client may be linked as a master record without being the provenance
  // parent. Resolve it with the same read and row-scope checks as other views.
  const clientStage = chain.find(stage => stage.id === 'clients');
  if (clientStage && !clientStage.record && src.clientId && !readGuard(a.config, a.role, 'clients')) {
    const linked = await getRecord(a.orgId, 'clients', String(src.clientId), scope);
    if (linked) {
      clientStage.state = 'done';
      clientStage.record = { id: linked.id, number: linked.number, title: linked.title || linked.name, status: linked.status };
    }
  }
  return NextResponse.json({
    chain,
    options,
    canRecordReceipt: ['ISSUED', 'OVERDUE', 'PARTIALLY_PAID'].includes(String(current.status || '').toUpperCase()) && visibleConversionResource(a.config,a.role,'payments') && !writeGuard(a.config,a.role,'payments') && !capabilityGuard(a.role,'records.create') && !billingGuard(a,{write:true}) && !a.temporaryPassword,
    convertedFrom: current.sourceId && current.sourceResource && visibleConversionResource(a.config,a.role,current.sourceResource) && await getRecord(a.orgId,current.sourceResource,current.sourceId,scope) ? {
      resource: current.sourceResource, id: current.sourceId,
      number: current.sourceNumber, label: current.sourceLabel,
      href: current.sourceResource ? hrefFor(org, { id: current.sourceId, resource: current.sourceResource }) : null,
    } : null,
  }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: Request, { params }: Ctx) {
  const { org, resource, id } = await params;
  const a = await apiAuth(org);
  const def = getResource(resource);
  if (!a || !def) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const baseRule = CONVERSION_RULES.find(r => r.id === String(body.to || '') && r.from === resource);
  const rule = baseRule ? workspaceConversionRule(baseRule,a.config) : undefined;
  if (!rule) return NextResponse.json({ error: 'Unknown conversion' }, { status: 400 });
  // Reject stale clients and direct requests as well as hiding the UI option.
  // A receipt must not be created until it can be allocated and settled atomically.
  if (rule.id === 'invoice-to-receipt') {
    return NextResponse.json({ error: 'Invoice receipt conversion is temporarily unavailable pending payment reconciliation.' }, { status: 409 });
  }

  if(a.temporaryPassword)return deny('Change your temporary password before creating records');
  const g = billingGuard(a, { write: true })
    || readGuard(a.config, a.role, resource)
    || capabilityGuard(a.role, 'records.create')
    || writeGuard(a.config, a.role, rule.to)
    || (rule.also || []).map(x => writeGuard(a.config, a.role, x.resource)).find(Boolean)
    || null;
  if (g) return g;
  if (!ruleAvailable(a, rule)) return deny('A required module is not enabled for your workspace');
  if (rule.sourcePatch && writeGuard(a.config, a.role, resource)) return deny('Your role cannot update the source record');

  const scope = await buildScope(a);
  const src = await getRecord(a.orgId, resource, id, scope);
  if (!src) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (rule.when && !rule.when(src)) return deny('This step is only for a contract with a client.', 409);
  const dealAsked = ['quote-to-job', 'tender-to-job'].includes(rule.id) && body.deal && typeof body.deal === 'object';
  const deal = dealAsked ? {
    depositPct: Number(body.deal.depositPct) || 0, retentionPct: Number(body.deal.retentionPct) || 0, startDate: String(body.deal.startDate || ''), endDate: String(body.deal.endDate || ''),
    defectsPeriod: body.deal.defectsPeriod === '' || body.deal.defectsPeriod == null ? null : Number(body.deal.defectsPeriod),
  } : null;
  if(rule.id==='quote-to-job'||deal){
    const errors:Record<string,string>=rule.id==='quote-to-job'?quoteAwardErrors(src,body.acceptance):{};
    if(deal){
      if(deal.depositPct<0||deal.depositPct>100)errors.depositPct='Enter a deposit from 0% to 100%.';
      if(deal.retentionPct<0||deal.retentionPct>100)errors.retentionPct='Enter a retention from 0% to 100%.';
      if(deal.startDate&&(!/^\d{4}-\d{2}-\d{2}$/.test(deal.startDate)||Number.isNaN(Date.parse(deal.startDate))))errors.startDate='Enter a valid start date.';
      if(deal.endDate&&(!/^\d{4}-\d{2}-\d{2}$/.test(deal.endDate)||Number.isNaN(Date.parse(deal.endDate))))errors.endDate='Enter a valid completion date.';
      else if(deal.endDate&&deal.startDate&&deal.endDate<deal.startDate)errors.endDate='Planned completion cannot be before the start date.';
      if(deal.defectsPeriod!==null&&(!Number.isInteger(deal.defectsPeriod)||deal.defectsPeriod<0))errors.defectsPeriod='Enter the defects period in whole months.';
    }
    if(Object.keys(errors).length)return NextResponse.json({error:Object.values(errors).join(' '),code:'QUOTE_AWARD_INVALID',errors},{status:422});
  }

  // Idempotency: one copy per source record per rule. Recheck inside POST so a
  // double click or a stale drawer cannot create duplicates.
  const existing = await fetchAll('records', q => q
    .eq('organization_id', a.orgId).eq('resource', rule.to).is('deleted_at', null),
  'id,resource,number,title,data');
  const duplicate = (existing || []).find(r => r.data?.sourceId === id && r.data?.sourceResource === resource);
  if (duplicate) return NextResponse.json({
    error: 'Already converted',
    existing: { id: duplicate.id, number: duplicate.number, title: duplicate.title, href: hrefFor(org, { id: duplicate.id, resource: rule.to }) },
  }, { status: 409 });

  const ctx = buildContext(a.config.tax);
  const sourceRow = { ...src, ...(deal ? { depositPct: deal.depositPct, retentionPct: deal.retentionPct, ...(deal.defectsPeriod !== null ? { defectsPeriod: deal.defectsPeriod } : {}) } : {}), id, resource, title: src.title || src.name || src.subject };
  // A tender carries the client's prices. What the work costs is on the quotation it was made from.
  const priced = rule.id !== 'tender-to-job' ? sourceRow : src.sourceResource === 'estimates' && src.sourceId && visibleConversionResource(a.config, a.role, 'estimates') ? await getRecord(a.orgId, 'estimates', String(src.sourceId), scope) : null;
  const targetDef = getResource(rule.to)!;
  const payload = { ...rule.build(sourceRow, ctx), ...provenance(resource, sourceRow) };
  if(rule.id==='quote-to-job')payload.scope=quoteAwardScope(sourceRow,body.acceptance,a.name,a.userId,new Date().toISOString());
  if (rule.id === 'tender-to-job' && priced) Object.assign(payload, { type: (priced as Record<string, any>).workType || null, proposedEstimateCost: proposedEstimateCost(priced) });
  if (deal?.endDate) payload.endDate = deal.endDate;
  if (deal?.startDate) Object.assign(payload, { startDate: deal.startDate, ...(deal.startDate <= ctx.today ? { status: 'ACTIVE' } : {}) });
  // Without the budgets register, the job itself holds the budget. Its sections
  // are still read from the quotation it came from.
  const budgetsOn = resourceFullyEnabled(a.config, 'budgets');
  if (deal && !budgetsOn && !writeGuard(a.config, a.role, 'projects')) payload.budget = priced ? proposedEstimateCost(priced) : null;
  const created = await createRecord(a.orgId, a.userId, a.name, targetDef, payload, a.config.limits, a.config.tax);
  if (!created.ok) return NextResponse.json({ error: 'Could not create the next record', errors: created.errors }, { status: created.status || 400 });

  const rows: any[] = [created.row];
  for (const step of rule.also || []) {
    const stepDef = getResource(step.resource)!;
    const stepPayload = {
      ...step.build(sourceRow, created.row, ctx),
      ...provenance(rule.to, { ...created.row, title: created.row.title || created.row.name }),
      ...(deal && step.resource === 'contracts' ? { status: 'ACTIVE', signedDate: ctx.today, ...(deal.endDate ? { completionDate: deal.endDate } : {}) } : {}),
    };
    const made = await createRecord(a.orgId, a.userId, a.name, stepDef, stepPayload, a.config.limits, a.config.tax);
    if (!made.ok) {
      // Keep the flow atomic from the user's point of view: undo the primary.
      await deleteRecord(a.orgId, a.userId, a.name, targetDef, created.row.id, undefined, true);
      return NextResponse.json({ error: `Could not create the ${step.label}`, errors: made.errors }, { status: 400 });
    }
    rows.push(made.row);
  }

  // The job and contract stand on their own. A budget or deposit invoice that
  // cannot be made is reported, so the person can add it from the job.
  const missed: string[] = [];
  if (deal) {
    const from = provenance(rule.to, { ...created.row, title: created.row.title || created.row.name });
    const extra = async (name: string, res: string, allowed: boolean, data: Record<string, any> | null, recordId?: string) => {
      if (!data) return;
      if (!allowed) { missed.push(name); return; }
      try {
        const made = await createRecord(a.orgId, a.userId, a.name, getResource(res)!, { ...data, ...from }, a.config.limits, a.config.tax, recordId);
        if (made.ok) rows.push(made.row); else missed.push(name);
      } catch { missed.push(name); }
    };
    await extra('budget', 'budgets', canReviewJobBudget(a.role, a.config), budgetsOn && priced ? acceptedBudget(priced, created.row) : null, initialBudgetId(a.orgId, created.row.id));
    await extra('deposit invoice', 'arInvoices', visibleConversionResource(a.config, a.role, 'arInvoices') && !writeGuard(a.config, a.role, 'arInvoices'),
      depositInvoice(rule.id === 'tender-to-job' ? { ...sourceRow, total: src.bidValue } : sourceRow, created.row, rows[1], deal.depositPct, ctx));
  }

  // The document this price came from belongs with the job from now on.
  if (deal) {
    const from = parseSource((priced as Record<string, unknown> | null)?.boqSource), ids = [...new Set([from?.fileId, ...(from?.fileIds || [])])].filter((x): x is string => typeof x === 'string').slice(0, 10);
    await fileDocs(a, ids, created.row.id).catch(() => 0);
  }

  let sourceUpdated = false;
  if (rule.sourcePatch) {
    const patched = await updateRecord(a.orgId, a.userId, a.name, def, id, rule.sourcePatch(sourceRow));
    sourceUpdated = patched.ok;
  }
  // The quotation behind the tender is won too. Its own checks may still refuse, and then the person is told.
  let quoteOpen: string | null = null;
  if (rule.id === 'tender-to-job' && deal && priced && ['DRAFT', 'INTERNAL_REVIEW', 'SUBMITTED'].includes(String(priced.status))) {
    const won = writeGuard(a.config, a.role, 'estimates') ? null : await updateRecord(a.orgId, a.userId, a.name, getResource('estimates')!, String(priced.id), { status: 'AWARDED' }).catch(() => null);
    if (!won?.ok) quoteOpen = String(priced.number || 'behind this tender');
  }
  await logActivity(a.orgId, a.userId, a.name, 'CONVERT', rule.to,
    `Converted ${sourceRow.number || resource} → ${rows.map(r => r.number).join(' + ')}`);

  return NextResponse.json({
    ok: true,
    rows, missed, quoteOpen,
    primary: created.row,
    href: hrefFor(org, { id: created.row.id, resource: rule.to }),
    sourceUpdated,
    sourceUpdateFailed: !!rule.sourcePatch && !sourceUpdated,
  }, { status: 201 });
}
