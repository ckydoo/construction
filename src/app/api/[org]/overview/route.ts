import { approvedByJob, contractWithVariations } from '@/lib/contract-value';
import { money } from '@/lib/format';
import { pipelineRows, moneyByCurrency } from '@/lib/commercial-summary';
import {payableSummary, billOutstanding} from '@/lib/payables';
import {lateInvoiceRows} from '@/lib/late-invoices';
import {computeJobProfitability,profitabilityCostBreakdown} from '@/lib/profitability';
import { councilAlerts } from '@/lib/council';
import { needsRenewal, paperHeadline } from '@/lib/papers';
import { loadPapers } from '@/lib/papers-data';
import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { countsByResource } from '@/lib/queries';
import { buildScope, visibleResources, rowsForScoped, walletClientAllowed } from '@/lib/access';
import { fetchAll } from '@/lib/fetch';
import { auditView, notificationView } from '@/lib/views';
import { isExternal } from '@/lib/catalog';
import { normaliseCurrencyConfig, sumInBase, toBase, hasRate } from '@/lib/currency';
import { moduleEnabled, hrefVisible, auditResourceVisible } from '@/lib/module-visibility';

/** Rolling six-month chart window, derived from today so the bars never go stale. */
function lastSixMonths() {
  const now = new Date();
  const out: { label: string; year: number; month: number }[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push({ label: d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }), year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 });
  }
  return out;
}
const months = lastSixMonths();
// One shared definition of money-on-the-books with job profitability and the
// receivables registers: everything except DRAFT and VOID counts as issued.
const issuedInvoice = (i: any) => !['DRAFT', 'VOID'].includes(String(i.status || '').toUpperCase());

export async function GET(_req: Request, { params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const a = await apiAuth(org); if (!a) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const scope = await buildScope(a);
  const visible = visibleResources(a);
  const cfg = normaliseCurrencyConfig(a.config.currency, a.org.baseCurrency);
  const modOn = (id: string) => moduleEnabled(a.config, id);
  const walletsOn = modOn('wallets');
  const ids = ['projects', 'clients', 'employees', 'equipment', 'rfis', 'changeOrders', 'incidents', 'certifications', 'inventory', 'timesheets', 'workOrders', 'expenses', 'arInvoices', 'apBills', 'payments', 'paymentApps', 'budgets', 'purchaseOrders', 'leads', 'tasks', 'punchLists', 'toolboxTalks', 'inspections', 'estimates', 'bids'].filter(r => visible.includes(r));
  const data: Record<string, any[]> = {};
  // One round of reads: nothing below needs the records first.
  const reading = Promise.all(ids.map(async r => { data[r] = await rowsForScoped(a, scope, r); }));
  const sb = await supabase();
  const [papers, notifications, audit, allCounts, walletRows, txns] = await Promise.all([
    loadPapers(a, scope).then(rows => rows.filter(needsRenewal)).catch(() => []),
    isExternal(a.role) ? Promise.resolve({ data: [] }) : sb.from('notifications').select('*').eq('organization_id', a.orgId).order('created_at', { ascending: false }).limit(12),
    isExternal(a.role) ? Promise.resolve({ data: [] }) : sb.from('audit_logs').select('*').eq('organization_id', a.orgId).order('created_at', { ascending: false }).limit(10),
    scope.kind ? Promise.resolve({}) : countsByResource(a.orgId, visible),
    walletsOn ? fetchAll('wallets', q => {
      let x = q.eq('organization_id', a.orgId);
      if (scope.kind === 'client') x = x.eq('client_id', scope.entityId!);
      else if (scope.kind === 'staff' && scope.clientIds.length) x = x.in('client_id', scope.clientIds);
      else if (scope.kind) x = x.eq('client_id', '__no_visible_wallet__');
      return x;
    }) : Promise.resolve([]),
    walletsOn ? fetchAll('wallet_transactions', q => {
      let x = q.eq('organization_id', a.orgId);
      if (scope.kind === 'client') x = x.eq('client_id', scope.entityId!);
      else if (scope.kind === 'staff' && scope.clientIds.length) x = x.in('client_id', scope.clientIds);
      else if (scope.kind) x = x.eq('client_id', '__no_visible_wallet__');
      return x;
    }, 'id,client_id,wallet_id,project_id,kind,amount_cents,currency,reversed_at,created_at') : Promise.resolve([]),
    reading,
  ]);
  const counts = scope.kind
    ? Object.fromEntries(ids.map(r => [r, (data[r] || []).length]))
    : Object.fromEntries(Object.entries(allCounts as Record<string, number>).filter(([k]) => visible.includes(k)));

  const scopedWallets = walletRows.filter(w => walletClientAllowed(a, w.client_id, scope));
  const scopedTxns = txns.filter(t => walletClientAllowed(a, t.client_id, scope));
  const txBase = (t: any) => toBase(t.amount_cents / 100, t.currency || cfg.base, cfg);
  const allocSum = scopedTxns.filter(t => t.kind === 'ALLOCATION' && !t.reversed_at).reduce((n, t) => n + txBase(t), 0);
  const topupSum = scopedTxns.filter(t => t.kind === 'TOPUP').reduce((n, t) => n + txBase(t), 0);
  const clients = data.clients || [];
  const walletCards = scopedWallets.map(w => ({
    clientId: w.client_id,
    clientName: clients.find(c => c.id === w.client_id)?.name || clients.find(c => c.id === w.client_id)?.title || w.client_id.slice(-8),
    balance: w.balance_cents / 100, currency: w.currency || cfg.base,
    baseBalance: toBase(w.balance_cents / 100, w.currency || cfg.base, cfg),
  })).sort((x, y) => y.baseBalance - x.baseBalance);

  const projects = data.projects || [], activeProjects = projects.filter(p => p.status === 'ACTIVE');
  const invoices = data.arInvoices || [], bills = data.apBills || [];
  // Money figures only count invoices that have been issued to the client —
  // drafts and voids are shown in the register but never in dashboard totals.
  const issuedInvoices = invoices.filter(issuedInvoice);
  const billed = sumInBase(issuedInvoices, 'total', cfg);
  const received = sumInBase(issuedInvoices, 'amountPaid', cfg);
  const approved = approvedByJob(data.changeOrders || []);
  const contractOf = (p: any) => toBase(contractWithVariations(p, approved) || 0, p.currency || cfg.base, cfg);
  const contractValue = activeProjects.reduce((t, p) => t + contractOf(p), 0);
  const outside = isExternal(a.role);
  const costToDate = outside ? undefined : sumInBase(activeProjects, 'costToDate', cfg);
  const progress = activeProjects.length ? Math.round(activeProjects.reduce((t, p) => t + (Number(p.progress) || 0), 0) / activeProjects.length) : 0;
  // Bars come from real issued invoices dated in each month — never from
  // invented values. Months with no invoices render as zero.
  const revenueSeries = months.map(m => ({
    label: m.label,
    value: issuedInvoices
      .filter(v => { const d = new Date(v.invoiceDate || ''); return !Number.isNaN(d.getTime()) && d.getUTCFullYear() === m.year && d.getUTCMonth() + 1 === m.month; })
      .reduce((t, v) => t + toBase(v.total, v.currency || cfg.base, cfg), 0),
  }));
  const costBreakdown=profitabilityCostBreakdown(projects.filter(p=>['ACTIVE','ON_HOLD','COMPLETED','CLOSED','PLANNING','BID'].includes(String(p.status))).map(project=>{
    const pick=(r:string)=>(data[r]||[]).filter(row=>row.projectId===project.id);
    return computeJobProfitability({org,project,cfg,budgets:pick('budgets'),changeOrders:pick('changeOrders'),apBills:pick('apBills'),expenses:pick('expenses'),timesheets:pick('timesheets'),workOrders:pick('workOrders')});
  }));
  const payables=payableSummary(bills,cfg);
  const todayKey = new Date().toISOString().slice(0, 10), weekKey = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const lateInvoices = lateInvoiceRows(issuedInvoices, { client: () => '', project: () => '' }, cfg.base);
  const billsDue = bills.filter(b => b.dueDate && String(b.dueDate).slice(0, 10) <= weekKey);
  const receipts = (data.payments || []).filter(x => String(x.direction).toUpperCase() === 'RECEIPT' && ['CLEARED', 'RECONCILED'].includes(String(x.status)) && String(x.paymentDate || '').slice(0, 7) === todayKey.slice(0, 7));
  const attention: any[] = [];
  const n = (rows: any[], one: string, many: string) => rows.length === 1 ? one : many;
  const push = (kind: string, title: string, detail: string, href: string, tone: string) => attention.push({ kind, title, detail, href, tone });
  const sumBase = (rows: any[], key: string) => sumInBase(rows, key, cfg);
  const plainSum = (rows: any[], key: string) => rows.reduce((t, r) => t + (Number(r[key]) || 0), 0);
  const today = new Date();
  const overdueRfis = (data.rfis || []).filter(r => r.status === 'OVERDUE' || (r.status === 'OPEN' && r.dueDate && new Date(r.dueDate) < today));
  if (overdueRfis.length) push('Site queries', `${overdueRfis.length} site ${n(overdueRfis,'query','queries')} waiting for a late answer`, overdueRfis.slice(0, 2).map(r => r.subject).join(' · '), '/m/rfis', 'red');
  const pendingCo = (data.changeOrders || []).filter(c => ['SUBMITTED', 'UNDER_REVIEW'].includes(c.status));
  if (pendingCo.length) push('Variations', `${pendingCo.length} ${n(pendingCo,'variation','variations')} waiting for approval`, `Worth ${money(sumBase(pendingCo, 'amount'), cfg.base)}`, '/m/changeOrders', 'amber');
  if (papers.length) push('Papers', paperHeadline(papers), papers.slice(0, 2).map(x => `${x.paper}${x.holder ? `, ${x.holder}` : ''}`).join(' · '), a.role === 'HR_MANAGER' ? '/m/certifications' : '/papers', papers.some(x => x.state === 'expired') ? 'red' : 'amber');
  const failed = outside ? [] : projects.flatMap(p => councilAlerts(p, todayKey).filter(x => x.kind === 'failed').map(x => ({ p, x })));
  if (failed.length) push('Council', `${failed.length} council ${n(failed,'inspection','inspections')} failed`, failed.slice(0, 2).map(({ p, x }) => `${x.stage.name}, ${p.name}`).join(' · '), new Set(failed.map(f => f.p.id)).size === 1 ? `/projects/${encodeURIComponent(failed[0].p.id)}?tab=work` : '/m/projects', 'red');
  const lowStock = (data.inventory || []).filter(s => ['LOW', 'OUT_OF_STOCK'].includes(s.status));
  if (lowStock.length) push('Stores', `${lowStock.length} stock ${n(lowStock,'item','items')} running low`, 'Send a material request to restock', '/m/inventory', 'amber');
  const openInc = (data.incidents || []).filter(i => i.status !== 'CLOSED');
  if (openInc.length) push('Safety', `${openInc.length} safety ${n(openInc,'incident','incidents')} still open`, 'Finish the follow-up and close them', '/m/incidents', 'red');
  const pendingTs = (data.timesheets || []).filter(t => t.status === 'SUBMITTED');
  if (pendingTs.length) push('Time sheets', `${pendingTs.length} time ${n(pendingTs,'sheet','sheets')} waiting for approval`, 'Approve them to add labour to job costs', '/m/timesheets', 'blue');
  const overdueInv = lateInvoices;
  if (overdueInv.length) push('Invoices', outside ? `${overdueInv.length} ${n(overdueInv,'invoice is','invoices are')} past the due date` : `${overdueInv.length} client ${n(overdueInv,'invoice','invoices')} overdue`, outside ? 'Open to see what is still to pay' : 'Follow up with the client', '/m/arInvoices', 'red');
  const lowWallets = walletCards.filter(w => w.balance > 0 && w.balance < 250000);
  if (lowWallets.length) push(outside ? 'Balance' : 'Wallets', outside ? 'Your advance balance is running low' : `${lowWallets.length} client ${n(lowWallets,'wallet','wallets')} running low`, outside ? 'You may be asked for a top-up' : 'Ask for a top-up before the next certificate', '/wallets', 'amber');
  const visibleAttention = attention.filter(x => hrefVisible(x.href, a.config));
  if (!visibleAttention.length) push('All clear', 'Nothing needs your attention', 'Your workspace is up to date', '/dashboard', 'green');
  else attention.splice(0, attention.length, ...visibleAttention);

  const pipeline = pipelineRows(data.leads || [], data.estimates || [], cfg);
  const fxRows = [...issuedInvoices, ...bills.filter(b => ['ISSUED','PARTIALLY_PAID','PAID','OVERDUE'].includes(b.status))];
  const fx = {
    base: cfg.base, rates: cfg.rates, enabled: cfg.enabled,
    updatedAt: cfg.updatedAt, updatedBy: cfg.updatedBy,
    money: moneyByCurrency(invoices, bills, cfg),
    missingRates: Array.from(new Set(fxRows.map(r => String(r.currency || cfg.base).toUpperCase())))
      .filter(c => !hasRate(c, cfg)),
  };

  // A check that was given no score says nothing about safety.
  const scored = (data.inspections || []).filter(x => x.score !== null && x.score !== undefined && x.score !== '');
  const responseBody = {
    kpis: {
      activeProjects: activeProjects.length, pipelineProjects: projects.filter(p => ['BID', 'PLANNING'].includes(p.status)).length,
      contractValue, costToDate, billed, outstanding: Math.max(0, billed - received), received,
      lateReceivable: lateInvoices.reduce((t, i) => t + toBase(i.amount, i.currency, cfg), 0), lateInvoices: lateInvoices.length,
      payablesDue: billsDue.reduce((t, b) => t + toBase(billOutstanding(b), b.currency || cfg.base, cfg), 0),
      receivedThisMonth: sumInBase(receipts, 'amount', cfg), receiptsThisMonth: receipts.length,
      payables: payables.outstanding, draftSupplierBills: payables.draftTotal, progress, employees: counts.employees || 0, equipment: counts.equipment || 0,
      clients: counts.clients || 0, openRfis: (data.rfis || []).filter(r => ['OPEN', 'OVERDUE', 'ANSWERED'].includes(r.status)).length,
      openChangeOrders: pendingCo.length, openIncidents: openInc.length, openPunch: (data.punchLists || []).filter(p => p.status !== 'CLOSED').length,
      safetyScore: scored.length ? Math.round(plainSum(scored, 'score') / scored.length) : null,
      pipelineValue: sumBase(pipeline.leads, 'value'),
      openQuotesValue: sumBase(pipeline.quotes, 'total'),
      awardedQuotesValue: sumBase((data.estimates || []).filter(e => e.status === 'AWARDED'), 'total')
        + sumBase((data.bids || []).filter(b => b.outcome === 'AWARDED'), 'bidValue'),
      certifiedValue: sumBase(data.paymentApps || [], 'netCertified'),
      committedPo: sumBase(data.purchaseOrders || [], 'amount'),
      walletBalance: walletCards.reduce((t, w) => t + w.baseBalance, 0),
      walletFunded: -allocSum,
      walletToppedUp: topupSum,
      walletCount: scopedWallets.length,
    },
    wallets: walletCards.slice(0, 6),
    projects: activeProjects.map(p => ({ id: p.id, name: p.name, code: p.code, type: p.type, progress: Number(p.progress) || 0, health: p.health,
      contractValue: contractOf(p), currency: p.currency || cfg.base,
      ...(outside ? {} : { costToDate: toBase(p.costToDate, p.currency || cfg.base, cfg) }), endDate: p.endDate, location: p.location,
      fundedAmount: Number(p.fundedAmount) || 0 })),
    revenueSeries, costBreakdown: outside ? [] : costBreakdown,
    attention,
    notifications: (notifications.data || [])
      .filter((n: any) => (!scope.kind || !n.user_id || n.user_id === a.userId) && hrefVisible(n.href, a.config))
      .map(notificationView),
    audit: (audit.data || [])
      .filter((x: any) => (!scope.kind || x.user_id === a.userId) && auditResourceVisible(x.resource, a.config))
      .map(auditView),
    counts, currency: cfg.base, fx,
  };
  return NextResponse.json(responseBody, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
