/* Job margin, cost and billing position, worked out from existing records under
 * the caller's own access. Used by the Job costs page and by Myla Assistant. */
import type { AuthCtx } from './auth';
import { buildScope, visibleResources, rowsForScoped } from './access';
import { normaliseCurrencyConfig } from './currency';
import { getRecord } from './records';
import { attributeReceiptsToProjects } from './receipt-attribution';
import {
  PROFITABILITY_RESOURCE_IDS, computeJobProfitability,
  summariseProfitability, profitabilityCostBreakdown, type ProfitabilityJob,
} from './profitability';

// Planning and bid-stage jobs are shown with provisional forecasts (clearly labelled, excluded from company forecast totals) so they are not silently hidden.
const INCLUDED_PROJECT_STATUSES = new Set(['ACTIVE', 'ON_HOLD', 'COMPLETED', 'CLOSED', 'PLANNING', 'BID']);

function groupByProject(rows: any[] = []) {
  const out = new Map<string, any[]>();
  for (const row of rows) {
    const id = String(row.projectId || '');
    if (!id) continue;
    const list = out.get(id) || [];
    list.push(row);
    out.set(id, list);
  }
  return out;
}

export async function loadJobProfitability(a: AuthCtx, org: string) {
  const cfg = normaliseCurrencyConfig(a.config.currency, a.org.baseCurrency);
  const scope = await buildScope(a);
  const visible = new Set(visibleResources(a));
  const needed = PROFITABILITY_RESOURCE_IDS.filter(r => visible.has(r));
  const data: Record<string, any[]> = {};
  await Promise.all(needed.map(async resource => {
    data[resource] = await rowsForScoped(a, scope, resource);
  }));

  const allInvoices = data.arInvoices || [];
  const invoiceById = new Map(allInvoices.map(i => [String(i.id), i]));
  const clearedReceipts = (data.payments || []).filter(x =>
    String(x.direction || '').toUpperCase() === 'RECEIPT' && ['CLEARED', 'RECONCILED'].includes(String(x.status || '').toUpperCase()));
  const attribution = await attributeReceiptsToProjects(a.orgId, clearedReceipts, async (invoiceId) =>
    invoiceById.get(invoiceId) || (await getRecord(a.orgId, 'arInvoices', invoiceId, scope).catch(() => null)));

  const projects = (data.projects || []).filter(p => INCLUDED_PROJECT_STATUSES.has(String(p.status || '').toUpperCase()));
  const grouped = Object.fromEntries(Object.entries(data).map(([key, rows]) => [key, groupByProject(rows)]));
  const pick = (resource: string, projectId: string) => (grouped[resource]?.get(projectId) || []) as any[];
  const clients = data.clients || [];
  const employees = data.employees || [];

  const jobs: ProfitabilityJob[] = projects.map(project => computeJobProfitability({
    org, project, cfg, clients, employees,
    contracts: pick('contracts', project.id),
    changeOrders: pick('changeOrders', project.id),
    budgets: pick('budgets', project.id),
    purchaseOrders: pick('purchaseOrders', project.id),
    apBills: pick('apBills', project.id),
    expenses: pick('expenses', project.id),
    timesheets: pick('timesheets', project.id),
    workOrders: pick('workOrders', project.id),
    arInvoices: pick('arInvoices', project.id),
    paymentApps: pick('paymentApps', project.id),
    payments: attribution.byProject.get(project.id) || [],
  })).sort((x, y) => {
    const rank = (j: ProfitabilityJob) => j.tone === 'red' ? 0 : j.tone === 'amber' ? 1 : j.tone === 'slate' ? 2 : 3;
    return rank(x) - rank(y) || x.forecastMargin - y.forecastMargin || y.revisedContract - x.revisedContract;
  });

  const summary = summariseProfitability(jobs);
  const missingRates = Array.from(new Set(jobs.flatMap(j => j.missingRates))).sort();
  return {
    base: cfg.base,
    currency: {
      base: cfg.base, rates: cfg.rates,
      updatedAt: cfg.updatedAt || null, updatedBy: cfg.updatedBy || null,
      missingRates,
    },
    summary: { ...summary, unallocatedCredit: attribution.unallocated },
    jobs,
    costBreakdown: profitabilityCostBreakdown(jobs),
    generatedAt: new Date().toISOString(),
  };
}
