import { taxVisibleFields } from '@/lib/tax-settings';
import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { getResource } from '@/lib/resources';
import { readGuard, createGuard, capabilityGuard, billingGuard, saveRefused } from '@/lib/guard';
import { buildScope, rowsForScoped } from '@/lib/access';
import { approvedByJob, contractWithVariations } from '@/lib/contract-value';
import { listRecords, createRecord, refOptions } from '@/lib/records';
import { validateWorkflowCreate } from '@/lib/workflow';
import { listSummary } from '@/lib/list-summary';
import { portalDef } from '@/lib/portal';
import { csvCell } from '@/lib/format';
import { lineItemsCsv } from '@/lib/csv-line-items';

type Ctx = { params: Promise<{ org: string; resource: string }> };
async function ctx(p: Promise<{ org: string; resource: string }>) {
  const { org, resource } = await p;
  const a = await apiAuth(org);
  const def = a ? portalDef(getResource(resource), a.role) : getResource(resource);
  return { a, def, resource };
}

export async function GET(req: Request, { params }: Ctx) {
  const { a, def, resource } = await ctx(params);
  if (!a) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!def) return NextResponse.json({ error: 'Unknown resource' }, { status: 404 });
  const g = readGuard(a.config, a.role, resource); if (g) return g;
  const scope = await buildScope(a);
  const url = new URL(req.url);
  const qp = Object.fromEntries(url.searchParams);
  if (qp.mode === 'refs') {
    const ids = qp.ids ? qp.ids.split(',').map(s=>s.trim()).filter(Boolean).slice(0, 500) : undefined;
    const limit = Number(qp.limit) || 300;
    const filters = (qp.clientId || qp.currency || qp.issued === '1')
      ? { clientId: qp.clientId || undefined, currency: qp.currency || undefined, issued: qp.issued === '1' }
      : undefined;
    return NextResponse.json({ options: await refOptions(a.orgId, def, limit, scope, qp.q, ids, filters) });
  }
  if (qp.mode === 'summary') return NextResponse.json(await listSummary(a.orgId, def, { q: qp.q, status: qp.status, projectId: qp.projectId }, scope, new Date().toISOString().slice(0, 10)));
  const csvMode = qp.mode === 'csv' || qp.mode === 'csv-items';
  if (csvMode) { const eg = capabilityGuard(a.role, 'exports'); if (eg) return eg; }
  if (qp.mode === 'csv-items' && !def.fields.some(f => f.type === 'items' && !f.hidden))
    return NextResponse.json({ error: 'This resource has no line items' }, { status: 400 });
  const result = await listRecords(a.orgId, def, {
    q: qp.q, view: qp.view, status: qp.status, projectId: qp.projectId, page: Number(qp.page) || 1,
    pageSize: Number(qp.pageSize) || 25, sort: qp.sort, dir: (qp.dir as 'asc' | 'desc'),
    all: qp.all === '1' || csvMode,
  }, scope);
  if (qp.mode === 'csv-items') {
    return new NextResponse(lineItemsCsv(result.rows, taxVisibleFields(def.fields, a.config.tax)), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${resource}-line-items.csv"` } });
  }
  if (qp.mode === 'csv') {
    const cols = taxVisibleFields(def.fields, a.config.tax).filter(f => !f.hidden);
    // Resolve names only through the same module, role and row-scope checks as
    // the corresponding reference endpoint. Keep IDs as separate columns.
    const labels: Record<string, Map<string, string>> = {};
    for (const f of cols) {
      if (f.type !== 'ref' || !f.ref || labels[f.ref]) continue;
      const target = getResource(f.ref);
      labels[f.ref] = new Map();
      if (!target || readGuard(a.config, a.role, f.ref)) continue;
      const keys = cols.filter(c => c.type === 'ref' && c.ref === f.ref).map(c => c.key);
      const ids = Array.from(new Set(result.rows.flatMap(r => keys.map(k => String(r[k] || '')).filter(Boolean))));
      for (let i = 0; i < ids.length; i += 500) {
        for (const option of await refOptions(a.orgId, target, 500, scope, undefined, ids.slice(i, i + 500))) {
          labels[f.ref].set(option.value, option.label);
        }
      }
    }
    const header = ['Record ID', 'Record no.', ...cols.flatMap(c => c.type === 'ref' ? [c.label, `${c.label} ID`] : [c.label])].map(csvCell).join(',');
    const body = result.rows.map(r => [csvCell(r.id), csvCell(r.number || ''), ...cols.flatMap(c => {
      const value = r[c.key];
      if (c.type === 'ref') return [csvCell(labels[c.ref || '']?.get(String(value || '')) || ''), csvCell(value)];
      // Structured lines remain valid JSON instead of JavaScript's "[object Object]".
      if (Array.isArray(value) && value.every(v => typeof v !== 'object' || v === null)) return [csvCell(value.join('; '))];
      return [csvCell(value)];
    })].join(',')).join('\n');
    return new NextResponse(`${header}\n${body}`, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${resource}.csv"` } });
  }
  // The list shows the same contract value as the job page: the agreed sum and the approved variations.
  if (resource === 'projects' && result.rows.length && !readGuard(a.config, a.role, 'changeOrders')) {
    const approved = approvedByJob(await rowsForScoped(a, scope, 'changeOrders'));
    return NextResponse.json({ ...result, rows: result.rows.map(r => approved.has(String(r.id)) ? { ...r, contractTotal: contractWithVariations(r, approved) } : r) });
  }
  return NextResponse.json(result);
}

export async function POST(req: Request, { params }: Ctx) {
  const { a, def, resource } = await ctx(params);
  if (!a) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!def) return NextResponse.json({ error: 'Unknown resource' }, { status: 404 });
  const g = billingGuard(a, { write: true }) || createGuard(a.config, a.role, resource) || capabilityGuard(a.role, 'records.create'); if (g) return g;
  const body = await req.json();
  const allowed = validateWorkflowCreate(resource, String(body?.status || ''), a.role);
  if (!allowed.ok) return NextResponse.json({ error: allowed.error, workflowGuarded: true }, { status: allowed.status });
  let result: Awaited<ReturnType<typeof createRecord>>;
  try { result = await createRecord(a.orgId, a.userId, a.name, def, body, a.config.limits, a.config.tax); }
  catch (e) { return saveRefused(e); }
  if (!result.ok) return NextResponse.json({ error: 'Validation failed', errors: result.errors }, { status: result.status || 400 });
  return NextResponse.json({ row: result.row, warning: result.warning }, { status: 201 });
}
