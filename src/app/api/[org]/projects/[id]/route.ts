import {computeJobProfitability} from '@/lib/profitability';
import { budgetRows, orderedNotBilled, owedByClient, recordSummaries } from '@/lib/job-overview';
import {payableSummary} from '@/lib/payables';
import { normaliseLines } from '@/lib/financial';
import { expiredPapers } from '@/lib/papers';
import { isSubcontract, subcontractSummaries } from '@/lib/subcontracts';
import { countedBudgets, jobFinance, pricedSource } from '@/lib/job-finance';
import { taxDefault } from '@/lib/tax-settings';
import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { readGuard, capabilityGuard } from '@/lib/guard';
import { canRead, isExternal, seesProfit } from '@/lib/catalog';
import { portalDef } from '@/lib/portal';
import { getResource } from '@/lib/resources';
import { getRecord } from '@/lib/records';
import { buildScope, rowsForScoped } from '@/lib/access';
import { fetchAll } from '@/lib/fetch';
import { normaliseCurrencyConfig, toBase } from '@/lib/currency';
import { resourceFullyEnabled, moduleEnabled, hrefVisible } from '@/lib/module-visibility';
import { attributeReceiptsToProjects } from '@/lib/receipt-attribution';

export async function GET(_req: Request, { params }: { params: Promise<{ org: string; id: string }> }) {
  const { org, id } = await params;
  const a = await apiAuth(org); if (!a) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const g = readGuard(a.config, a.role, 'projects') || capabilityGuard(a.role, 'project360'); if (g) return g;
  const scope = await buildScope(a);
  const cfg = normaliseCurrencyConfig(a.config.currency, a.org.baseCurrency);
  const walletsOn = moduleEnabled(a.config, 'wallets') && hrefVisible('/wallets', a.config);
  const project = await getRecord(a.orgId, 'projects', id, scope);
  if (!project) return NextResponse.json({ error: 'Project not found' }, scope.kind ? { status: 403 } : { status: 404 });
  const sourceResource=String(project.sourceResource||'');
  const source=project.sourceId&&['estimates','bids'].includes(sourceResource)&&resourceFullyEnabled(a.config,sourceResource)&&canRead(a.role,sourceResource)?await getRecord(a.orgId,sourceResource,String(project.sourceId),scope):null;
  const related = ['tasks', 'contracts', 'changeOrders', 'rfis', 'submittals', 'documents', 'dailyLogs', 'meetings', 'punchLists', 'permits', 'budgets', 'arInvoices', 'paymentApps', 'purchaseOrders', 'timesheets', 'workOrders', 'incidents', 'inspections', 'ncrs', 'equipment', 'crews', 'expenses', 'apBills', 'payments', 'toolboxTalks', 'itps']
    .filter(r => resourceFullyEnabled(a.config, r) && canRead(a.role, r));
  // Fetch every org receipt: money pinned to neither job nor invoice must
  // not disappear, and allocation-derived attribution needs the unassigned ones.
  const grouped: Record<string, any[]> = {};
  await Promise.all(related.map(async r => {
    grouped[r] = r === 'payments'
      ? await rowsForScoped(a, scope, r)
      : await rowsForScoped(a, scope, r, id);
  }));
  for (const k of Object.keys(grouped)) if (k !== 'payments') grouped[k] = grouped[k].filter(x => x.projectId === id);
  const budgets = countedBudgets(grouped.budgets || [], grouped.changeOrders || []), apps = (grouped.paymentApps || []).filter(b=>['CERTIFIED','PARTIALLY_PAID','PAID'].includes(String(b.status||'')));
  const allInvoices = grouped.arInvoices || [];
  // Match job profitability: money figures only count invoices issued to the
  // client. Drafts and voids stay in the register but are excluded here.
  const invoices = allInvoices.filter(i => !['DRAFT', 'VOID'].includes(String(i.status || '').toUpperCase()));
  // Cash attributed to this job: explicit receipt links +
  // every non-reversed allocation to this job's invoices.
  const allInvoicesForScope = grouped.arInvoices || [];
  const invoiceById = new Map(allInvoicesForScope.map(i => [String(i.id), i]));
  const ourInvoices = new Set(allInvoicesForScope.map(i => String(i.id)));
  const clearedReceipts = (grouped.payments || []).filter(x =>
    String(x.direction || '').toUpperCase() === 'RECEIPT' && ['CLEARED', 'RECONCILED'].includes(String(x.status || '').toUpperCase()));
  const attribution = await attributeReceiptsToProjects(a.orgId, clearedReceipts, async (invoiceId) => {
    const cached = invoiceById.get(invoiceId);
    if (cached) return cached;
    if (!ourInvoices.has(invoiceId)) {
      // Line points at another job's invoice: resolve it so the project
      // attribution is correct there (the other project's own endpoint
      // recomputes its own share).
      return await getRecord(a.orgId, 'arInvoices', invoiceId, scope).catch(() => null);
    }
    return null;
  });
  const projectReceipts = attribution.byProject.get(id) || [];
  const sum = (rows: any[], key: string) => rows.reduce((t, r) => t + toBase(r[key], r.currency || project.currency || cfg.base, cfg), 0);

  const allocs = walletsOn ? await fetchAll('wallet_transactions', q => q
    .eq('organization_id', a.orgId).eq('project_id', id).eq('kind', 'ALLOCATION')) : [];
  allocs.sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
  const funded = -allocs.filter(t => !t.reversed_at).reduce((n, t) => n + toBase(t.amount_cents / 100, t.currency || cfg.base, cfg), 0);
  const target = toBase(project.contractValue || project.budget || 0, project.currency || cfg.base, cfg);
  const walletClientId = String(project.clientId || '');
  const clientRec = walletClientId && resourceFullyEnabled(a.config, 'clients') && canRead(a.role, 'clients') ? await getRecord(a.orgId, 'clients', walletClientId, scope) : null;
  const sb = await supabase();
  const { data: walletRow } = walletsOn && walletClientId ? await sb.from('wallets').select('*')
    .eq('organization_id', a.orgId).eq('client_id', walletClientId).maybeSingle() : { data: null };

  const totals = {
    originalBudget: sum(budgets, 'originalBudget'), committed: sum(budgets, 'committed'), actual: sum(budgets, 'actualToDate'),
    forecast: sum(budgets, 'forecastToComplete'), billed: sum(invoices, 'total'),
    billedNet: invoices.reduce((t, i) => {
      const net = i.amount !== undefined && i.amount !== null && i.amount !== ''
        ? Number(i.amount) : Math.max(0, Number(i.total || 0) - Number(i.vatAmount || 0));
      return t + toBase(net, i.currency || project.currency || cfg.base, cfg);
    }, 0),
    vatBilled: sum(invoices, 'vatAmount'),
    received: projectReceipts.reduce((t, r) => t + toBase(r.amount, r.currency || project.currency || cfg.base, cfg), 0),
    receivedFromInvoices: sum(invoices, 'amountPaid'),
    certified: sum(apps, 'netCertified'), variations: sum((grouped.changeOrders || []).filter(v=>['APPROVED','INCLUDED_IN_CERT'].includes(String(v.status||''))), 'amount'),
    tasksComplete: (grouped.tasks || []).filter(t => t.status === 'COMPLETE').length, tasksTotal: (grouped.tasks || []).length,
    walletFunded: funded, walletTarget: target, walletRemaining: Math.max(0, target - funded), walletFundingPct: target ? Math.min(100, Math.round(funded / target * 100)) : 0,
  };
  const originalCurrency = String(project.currency || cfg.base).toUpperCase();
  const contract = toBase(project.contractValue || project.budget || 0, originalCurrency, cfg);
  // Use the exact same approved-budget/transaction policy as Reports.
  const job = computeJobProfitability({org,project,cfg,budgets:grouped.budgets||[],changeOrders:grouped.changeOrders||[],apBills:grouped.apBills||[],expenses:grouped.expenses||[],timesheets:grouped.timesheets||[],workOrders:grouped.workOrders||[]});
  const total = contract + (project.contractValue === undefined ? 0 : totals.variations);
  const today = new Date().toISOString().slice(0, 10), own = project.currency || cfg.base;
  const outside = isExternal(a.role);
  // A total without the supplier bills and expenses in it is wrong, so people who cannot open those
  // see no job cost at all. A cost typed on the job itself is whole and stays.
  const costKnown = !outside && (job.costSource === 'project' || seesProfit(a.role));
  const subs = !outside && grouped.apBills ? (grouped.contracts || []).filter(isSubcontract) : [];
  const firms = subs.length && canRead(a.role, 'subcontractors') ? await rowsForScoped(a, scope, 'subcontractors') : [];
  const { payments: _receipts, ...onJob } = grouped;
  return NextResponse.json({
    records: recordSummaries(onJob, cfg, own, today),
    owed: grouped.arInvoices ? owedByClient(allInvoices, cfg, own, today) : null,
    // The builder's own cost figures never leave the server for a client or subcontractor.
    cost: !costKnown ? null : {
      budget: job.budget, actual: job.actualCost, source: job.costSource, categories: job.categories,
      forecast: totals.forecast, committed: grouped.purchaseOrders ? orderedNotBilled(grouped.purchaseOrders, grouped.apBills || [], cfg, own) : 0,
      lines: budgetRows(grouped.budgets || [], cfg, own, job.costSource === 'budget lines', grouped.changeOrders || []),
    },
    markup: outside ? undefined : Number(source?.markup) || 0,
    finance: outside ? null : jobFinance({ project, source: pricedSource(sourceResource, source), grouped, cfg, today, showCost: seesProfit(a.role) && ['none', 'transactions'].includes(job.costSource), taxRate: taxDefault(a.config.tax) }),
    subcontracts: subcontractSummaries(subs, grouped.apBills || [], new Map(firms.map(f => [String(f.id), String(f.name || f.title || '')]))).map(s => ({ ...s, papers: expiredPapers(firms.find(f => f.id === subs.find(c => c.id === s.id)?.counterparty), today) })),
    supplierPayables:isExternal(a.role)?null:payableSummary(grouped.apBills||[],cfg),
    sourceDocument: source ? {title:source.name||source.title||source.number,number:source.number,resource:sourceResource,href:`/${encodeURIComponent(org)}/m/${sourceResource}?open=${encodeURIComponent(source.id)}`,items:normaliseLines(source.items).slice(0,100).map(line=>({description:line.description,unit:line.unit,qty:line.qty,unitPrice:line.unitPrice,total:line.total}))} : null,
    project: { ...project, clientName: clientRec?.name || clientRec?.title || null }, grouped, totals, currency: cfg.base,
    display: {
      currency: cfg.base, originalCurrency,
      contractValue: total, ...(!costKnown ? {} : { costToDate: job.actualCost, costNotIncluded: job.costNotIncluded, ...(seesProfit(a.role) ? { margin: total - job.actualCost } : {}) }),
    },
    wallet: walletsOn ? {
      clientId: walletClientId, clientName: clientRec?.name || clientRec?.title || null,
      balance: walletRow ? toBase(walletRow.balance_cents / 100, walletRow.currency || cfg.base, cfg) : null,
      currency: cfg.base, originalCurrency: walletRow?.currency || cfg.base,
      funded, remaining: Math.max(0, target - funded), target,
      transactions: allocs.slice(0, 50).map(t => ({
        id: t.id, amount: t.amount_cents / 100,
        amountBase: toBase(t.amount_cents / 100, t.currency || cfg.base, cfg),
        currency: t.currency || cfg.base, note: t.note, actorName: t.actor_name,
        reversedAt: t.reversed_at || null, createdAt: t.created_at,
      })),
      href: `/wallets?client=${encodeURIComponent(walletClientId)}`,
    } : null,
    defs: Object.fromEntries(related.map(r => [r, portalDef(getResource(r), a.role)])),
  });
}
