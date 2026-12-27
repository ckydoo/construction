/* Reads one job and everything its money depends on, as the signed-in person may see it. */
import type { AuthCtx } from './auth';
import { buildScope, rowsForScoped } from './access';
import { canRead } from './catalog';
import { normaliseCurrencyConfig } from './currency';
import { jobFinance, pricedSource } from './job-finance';
import { resourceFullyEnabled } from './module-visibility';
import { getRecord } from './records';
import { taxDefault } from './tax-settings';

const NEEDED = ['contracts', 'changeOrders', 'arInvoices', 'paymentApps', 'budgets'];
export async function loadJobFinance(a: AuthCtx, projectId: string, editing?: string) {
  const scope = await buildScope(a);
  const project = await getRecord(a.orgId, 'projects', projectId, scope);
  if (!project) return null;
  const on = (r: string) => resourceFullyEnabled(a.config, r) && canRead(a.role, r);
  const from = String(project.sourceResource || '');
  const source = pricedSource(from, project.sourceId && ['estimates', 'bids'].includes(from) && on(from) ? await getRecord(a.orgId, from, String(project.sourceId), scope) : null);
  const grouped: Record<string, any[]> = {};
  await Promise.all(NEEDED.filter(on).map(async r => { grouped[r] = (await rowsForScoped(a, scope, r, projectId)).filter(x => x.projectId === projectId); }));
  const cfg = normaliseCurrencyConfig(a.config.currency, a.org.baseCurrency);
  const finance = jobFinance({ project, source, grouped, cfg, today: new Date().toISOString().slice(0, 10), showCost: false, taxRate: taxDefault(a.config.tax), editing });
  return { project, source, grouped, finance, scope };
}
