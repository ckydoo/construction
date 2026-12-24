import { recordInvariantErrors } from './record-invariants';
import { quotePrice, round4, type ClientPriceView } from './quote-pricing';
/* Quote Studio: one plain-language draft object shared by the full-page
 * builder, reusable templates and the quote-template API. The final payload is
 * still a normal `estimates` record, so PDFs, conversions, RBAC, reporting and
 * the Convert to… chain keep working without a parallel data model. */
import { CURRENCIES, PROJECT_TYPES } from './resources';
import {
  LINE_CATEGORIES, normaliseLines, type DocLine, type LineCategory,
} from './financial';

export type QuoteLine = DocLine & { category: LineCategory };

export type QuoteDraft = {
  name: string;
  clientId: string;
  leadId: string;
  workType: string;
  currency: string;
  submittedDate: string;
  validUntil?: string;
  noExpiry?: boolean;
  submissionReviewed?: boolean;
  status: string;
  markup: number;
  contingencyPct?: number;
  depositPct?: number;
  retentionPct?: number;
  clientPrices?: ClientPriceView;
  /** Which file and columns an imported BOQ came from (see boq.ts). */
  boqSource?: string;
  revision: number;
  scope: string;
  items: QuoteLine[];
};

export type QuoteTemplatePayload = {
  name: string;
  workType: string;
  currency: string;
  markup: number;
  contingencyPct?: number;
  retentionPct?: number;
  scope: string;
  items: QuoteLine[];
};

export type QuoteTemplate = {
  id: string;
  name: string;
  description: string;
  payload: QuoteTemplatePayload;
  builtIn?: boolean;
  icon?: string;
  accent?: string;
  createdByName?: string;
  updatedAt?: string;
};

const round2 = (v: number) => Math.round(v * 100) / 100;
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const text = (v: unknown, max = 3000) => String(v ?? '').replace(/\r/g, '').trim().slice(0, max);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function emptyQuoteLine(category: LineCategory = 'labour'): QuoteLine {
  return { description:'', detail:'', qty:1, unitPrice:0, total:0, category };
}

function quoteLine(raw: any, fallback: LineCategory = 'materials'): QuoteLine {
  const line = normaliseLines([raw])[0];
  if (!line) return emptyQuoteLine(fallback);
  return {
    ...line,
    qty: Math.max(0, n(line.qty)),
    unitPrice: Math.max(0, n(line.unitPrice)),
    total: round2(Math.max(0, n(line.qty)) * Math.max(0, n(line.unitPrice))),
    category: line.category || fallback,
  };
}

const line = (
  description: string, detail: string, qty: number, unitPrice: number, category: LineCategory,
  unit?: string,
): QuoteLine => ({
  description, detail, qty, unitPrice, total: round2(qty * unitPrice), category,
  ...(unit ? { unit } : {}),
});

export const QUOTE_VALID_DAYS = 30;
/** Calendar date in the user's own time zone, as a date input expects it. */
export function localDay(offsetDays = 0, from?: string): string {
  const d = from ? new Date(`${from}T00:00:00`) : new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** A new quotation is dated today and valid for 30 days until someone changes it. */
export function withDefaultDates(draft: QuoteDraft): QuoteDraft {
  const submittedDate = draft.submittedDate || localDay();
  return { ...draft, submittedDate, validUntil: draft.noExpiry ? '' : draft.validUntil || localDay(QUOTE_VALID_DAYS, submittedDate) };
}

export function blankQuoteDraft(): QuoteDraft {
  return withDefaultDates({
    name:'', clientId:'', leadId:'', workType:'Commercial building', currency:'USD',
    submittedDate:'', validUntil:'', status:'DRAFT', markup:15, revision:0, scope:'',
    items:[emptyQuoteLine('labour')],
  });
}

export const BUILT_IN_QUOTE_TEMPLATES: QuoteTemplate[] = [
  {
    id:'starter-renovation', name:'Renovation starter', icon:'Wand2', accent:'from-orange-50 to-amber-100',
    description:'A clear five-line starting point for small refurbishments and fit-outs.', builtIn:true,
    payload:{
      name:'Interior renovation quotation', workType:'Fit-out / refurb', currency:'USD', markup:18,
      scope:'Includes labour, standard materials, site cleaning and handover. Excludes structural alterations, statutory approvals and items not listed below. Valid for 30 days.',
      items:[
        line('Strip out and prepare existing areas', 'Protect adjacent finishes; remove nominated fixtures', 1, 1800, 'labour', 'sum'),
        line('Supply plasterboard, trims and fixings', 'Standard specification, delivered to site', 1, 2600, 'materials', 'sum'),
        line('Install partitions and ceilings', 'Setting out, framing, boarding and jointing', 48, 32, 'labour', 'm²'),
        line('Paint and finish', 'Two coats to prepared surfaces', 1, 1450, 'subcontract', 'sum'),
        line('Site supervision and cleaning', 'Daily checks, waste removal and final clean', 1, 850, 'overheads', 'sum'),
      ],
    },
  },
  {
    id:'starter-concrete', name:'Concrete & civils', icon:'HardHat', accent:'from-sky-50 to-blue-100',
    description:'Excavation, reinforcement, concrete and finishing for a small civil package.', builtIn:true,
    payload:{
      name:'Concrete works quotation', workType:'Civil / roads', currency:'USD', markup:15,
      scope:'Includes setting out, excavation, blinding, reinforcement, concrete placement and curing. Excludes spoil removal off site, testing fees and unforeseen underground services. Valid for 30 days.',
      items:[
        line('Bulk excavation', 'Machine and hand trim to formation level', 120, 18, 'plant', 'm³'),
        line('Blinding concrete', '50 mm class 15/20 blinding', 18, 95, 'materials', 'm³'),
        line('Reinforcement supply and fix', 'B500B mesh and bars as per drawings', 2.4, 1450, 'subcontract', 'tonne'),
        line('Structural concrete', 'Class 30/37, placed, vibrated and cured', 46, 185, 'materials', 'm³'),
        line('Formwork and finishing', 'Edge forms and power-floated surface', 1, 3200, 'labour', 'm²'),
      ],
    },
  },
  {
    id:'starter-maintenance', name:'Maintenance call-out', icon:'Wrench', accent:'from-emerald-50 to-teal-100',
    description:'Fast, uncomplicated pricing for reactive repairs and small works.', builtIn:true,
    payload:{
      name:'Reactive maintenance quotation', workType:'Commercial building', currency:'USD', markup:22,
      scope:'Includes one site attendance during normal working hours, diagnosis, minor consumables and a short written report. Replacement parts and follow-up works are quoted separately. Valid for 14 days.',
      items:[
        line('Call-out and site attendance', 'Travel, inspection and fault diagnosis', 1, 180, 'labour', 'sum'),
        line('Skilled technician', 'Up to four hours on site', 4, 45, 'labour', 'hour'),
        line('Minor consumables', 'Sealants, fixings and standard spares', 1, 95, 'materials', 'sum'),
        line('Supervision and report', 'Quality check and close-out note', 1, 75, 'overheads', 'sum'),
      ],
    },
  },
  {
    id:'starter-electrical', name:'Electrical package', icon:'Zap', accent:'from-violet-50 to-purple-100',
    description:'Containment, cabling, distribution and testing for a typical small installation.', builtIn:true,
    payload:{
      name:'Electrical installation quotation', workType:'Commercial building', currency:'USD', markup:20,
      scope:'Includes containment, cabling, final connections, labelling and a standard test certificate. Excludes utility fees, standby power and builder work. Valid for 30 days.',
      items:[
        line('Cable trays and conduit', 'Supply and fix galvanised containment', 65, 22, 'materials', 'm'),
        line('Power and lighting cable', 'Sized and installed to approved layout', 420, 6.5, 'materials', 'm'),
        line('Distribution board', '12-way board with protective devices', 1, 1450, 'materials', 'no'),
        line('Installation labour', 'Electrician and assistant', 36, 48, 'labour', 'hour'),
        line('Testing and commissioning', 'Continuity, insulation and functional tests', 1, 620, 'subcontract', 'sum'),
      ],
    },
  },
];

export function quoteTotals(draft: QuoteDraft) {
  const lines = validQuoteLines(draft);
  const markupPct = clamp(n(draft.markup), 0, 1000);
  const price = quotePrice(lines, markupPct, draft.contingencyPct);
  const subtotal = price.cost, markupAmount = price.profit, total = price.total;
  const byCategory = Object.fromEntries(LINE_CATEGORIES.map(c => [c.id, 0])) as Record<LineCategory, number>;
  for (const l of lines) {
    const cost = round2(l.qty * l.unitPrice), parts = Object.entries(l.buildUp || {}) as [LineCategory, number][];
    const built = parts.reduce((t, [, v]) => t + v, 0);
    let left = cost;
    // A rate made up of materials, labour and plant is counted under each of them.
    if (built > 0) for (const [part, v] of parts) { const share = round2(cost * v / built); byCategory[part] = round2(byCategory[part] + share); left = round2(left - share); }
    if (left) byCategory[built > 0 ? parts[0][0] : l.category] = round2(byCategory[built > 0 ? parts[0][0] : l.category] + left);
  }
  return { lines, subtotal, markupPct, markupAmount, total, byCategory, price };
}

export function validQuoteLines(draft: QuoteDraft): QuoteLine[] {
  return (draft.items || [])
    .map(l => quoteLine(l))
    .filter(l => !!text(l.description));
}

/** Older quotes may have only the five cost buckets or a single total. Turn
 *  them into editable lines without changing the stored quote total. */
function linesFromLegacyRow(row: any, markupPct: number): QuoteLine[] {
  const out: QuoteLine[] = [];
  for (const c of LINE_CATEGORIES) {
    const amount = n(row?.[c.recordKey]);
    if (amount > 0) out.push(line(c.label, '', 1, round2(amount), c.id));
  }
  if (out.length) return out;
  const total = n(row?.total);
  if (total > 0) {
    const base = round2(total / (1 + markupPct / 100));
    out.push(line(text(row?.name || row?.title || 'Quoted works', 160), '', 1, base, 'materials'));
  }
  return out.length ? out : [emptyQuoteLine('labour')];
}

export function quoteDraftFromRow(row: any): QuoteDraft {
  const markup = clamp(n(row?.markup), 0, 1000);
  const stored = normaliseLines(row?.items);
  const items = stored.length
    ? stored.map(l => quoteLine(l))
    : linesFromLegacyRow(row, markup);
  return {
    name: text(row?.name || row?.title, 160),
    clientId: text(row?.clientId, 80),
    leadId: text(row?.leadId, 80),
    workType: PROJECT_TYPES.includes(text(row?.workType)) ? text(row?.workType) : PROJECT_TYPES[0],
    currency: CURRENCIES.includes(text(row?.currency)) ? text(row?.currency) : 'USD',
    submittedDate: text(row?.submittedDate, 20),
    validUntil: text(row?.validUntil, 20),
    noExpiry: row?.noExpiry === true,
    submissionReviewed: row?.submissionReviewed === true,
    status: text(row?.status, 40) || 'DRAFT',
    markup,
    contingencyPct: clamp(n(row?.contingencyPct), 0, 100),
    // Not set means the quotation follows the company's deposit.
    depositPct: row?.depositPct == null || row.depositPct === '' ? undefined : clamp(n(row.depositPct), 0, 100),
    retentionPct: clamp(n(row?.retentionPct), 0, 100),
    clientPrices: ['SECTION', 'TOTAL'].includes(row?.clientPrices) ? row.clientPrices : 'LINES',
    boqSource: text(row?.boqSource, 12000),
    revision: Math.max(0, Math.round(n(row?.revision))),
    scope: text(row?.scope),
    items: items.length ? items : [emptyQuoteLine('labour')],
  };
}

export function sanitiseTemplatePayload(raw: any): QuoteTemplatePayload {
  const source = raw && typeof raw === 'object' ? raw : {};
  const markup = clamp(n(source.markup), 0, 1000);
  const rawItems = Array.isArray(source.items) ? source.items : [];
  const items = rawItems
    // A place in one client's Excel file means nothing in the next quotation.
    .map((x: any) => { const { source: _place, ...l } = quoteLine(x); return l; })
    .filter((x: QuoteLine) => !!text(x.description) || x.unitPrice > 0);
  return {
    name: text(source.name, 140) || 'Untitled quotation',
    workType: PROJECT_TYPES.includes(text(source.workType)) ? text(source.workType) : PROJECT_TYPES[0],
    currency: CURRENCIES.includes(text(source.currency)) ? text(source.currency) : 'USD',
    markup,
    contingencyPct: clamp(n(source.contingencyPct), 0, 100),
    retentionPct: clamp(n(source.retentionPct), 0, 100),
    scope: text(source.scope),
    items: items.length ? items : [emptyQuoteLine('labour')],
  };
}

export function quoteDraftFromTemplate(template: QuoteTemplate, base?: QuoteDraft): QuoteDraft {
  const payload = sanitiseTemplatePayload(template.payload);
  const root = base || blankQuoteDraft();
  // Keep the date in step with wording such as "Valid for 14 days", unless the
  // user already chose their own date.
  const days = Number(/valid for (\d{1,3}) days/i.exec(payload.scope)?.[1] || 0);
  const untouched = !!root.submittedDate && root.validUntil === localDay(QUOTE_VALID_DAYS, root.submittedDate);
  return {
    ...root,
    ...(days && untouched ? { validUntil: localDay(days, root.submittedDate) } : {}),
    submissionReviewed: false,
    name: payload.name,
    workType: payload.workType,
    currency: payload.currency,
    markup: payload.markup,
    contingencyPct: payload.contingencyPct,
    retentionPct: payload.retentionPct,
    boqSource: '',
    scope: payload.scope,
    items: payload.items.map(x => ({ ...x })),
  };
}

export function templatePayloadFromDraft(draft: QuoteDraft): QuoteTemplatePayload {
  return sanitiseTemplatePayload({
    name: draft.name, workType: draft.workType, currency: draft.currency,
    markup: draft.markup, contingencyPct: draft.contingencyPct, retentionPct: draft.retentionPct, scope: draft.scope, items: draft.items,
  });
}

export function toRecordPayload(draft: QuoteDraft, status?: string): Record<string, any> {
  const totals = quoteTotals(draft);
  const items = totals.lines.map(l => ({
    description: text(l.description, 500), detail: text(l.detail, 500),
    qty: round4(l.qty), unit: text(l.unit, 20) || null,
    unitPrice: round4(l.unitPrice),
    total: round2(round4(l.qty) * round4(l.unitPrice)), category: l.category,
    ...(l.section ? { section: l.section } : {}), ...(l.itemNo ? { itemNo: l.itemNo } : {}),
    ...(l.provisional ? { provisional: true } : {}), ...(l.buildUp ? { buildUp: l.buildUp } : {}), ...(l.source ? { source: l.source } : {}),
  }));
  return {
    name: text(draft.name, 160),
    clientId: text(draft.clientId, 80) || null,
    leadId: text(draft.leadId, 80) || null,
    workType: draft.workType || null,
    labourCost: totals.byCategory.labour,
    materialCost: totals.byCategory.materials,
    plantCost: totals.byCategory.plant,
    subcontractCost: totals.byCategory.subcontract,
    overheads: totals.byCategory.overheads,
    markup: totals.markupPct,
    contingencyPct: clamp(n(draft.contingencyPct), 0, 100),
    depositPct: draft.depositPct === undefined ? null : clamp(n(draft.depositPct), 0, 100),
    retentionPct: clamp(n(draft.retentionPct), 0, 100),
    clientPrices: draft.clientPrices || 'LINES',
    boqSource: text(draft.boqSource, 12000) || null,
    total: totals.total,
    revision: Math.max(0, Math.round(n(draft.revision))),
    submittedDate: text(draft.submittedDate, 20) || null,
    validUntil: text(draft.validUntil, 20) || null,
    noExpiry: draft.noExpiry === true,
    submissionReviewed: draft.submissionReviewed === true,
    currency: CURRENCIES.includes(draft.currency) ? draft.currency : 'USD',
    scope: text(draft.scope) || null,
    items,
    status: status || draft.status || 'DRAFT',
  };
}

export function validateQuoteDraft(draft: QuoteDraft, requireClient = false): Record<string, string> {
  const errors: Record<string, string> = {};
  Object.assign(errors, recordInvariantErrors('estimates', toRecordPayload(draft)));
  if (!text(draft.name)) errors.name = 'Give the quotation a short, recognisable title';
  if (requireClient && !text(draft.clientId)) errors.clientId = 'Choose a client before marking this quote ready to send';
  if ((draft.items || []).some(l => !text(l.description) && n(l.unitPrice) > 0)) errors.items = 'One line has a price but no description. Say what the work is, or remove the line.';
  if (!validQuoteLines(draft).length) errors.items = 'Add at least one priced line with a description, quantity and rate';
  return errors;
}

/** What is still missing before a quotation can be sent or awarded as a job. */
export function quoteReadiness(draft: QuoteDraft): Record<string, string> {
  return validateQuoteDraft({ ...draft, status: 'SUBMITTED' }, true);
}

export function quoteStudioHref(org: string, mode: 'new'|'edit', id?: string) {
  return `/${org}/quotes/${mode === 'edit' && id ? `${encodeURIComponent(id)}/edit` : 'new'}`;
}
