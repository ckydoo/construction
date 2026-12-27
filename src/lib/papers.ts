/* Papers that run out: the company's own, and those of its subcontractors,
 * suppliers, machines and people. Each already has a place in Myla; this reads
 * the dates together so one list can warn about all of them. Pure. */
type Row = Record<string, any>;
export const SOON_DAYS = 30;
/** Notices stop this long after a paper runs out. The list and Home keep showing it. */
export const JUST_EXPIRED_DAYS = 14;

type Source = { field: string; paper: string };
const SOURCES: Record<string, { group: string; fields: Source[]; /** No longer in use, so its dates do not matter. */ done: string[]; roles: string[] }> = {
  documents: { group: 'Your company', fields: [{ field: 'expiryDate', paper: '' }], done: ['SUPERSEDED', 'VOID'], roles: [] },
  subcontractors: { group: 'Subcontractors', fields: [{ field: 'taxClearanceExpiry', paper: 'Tax clearance' }, { field: 'insuranceExpiry', paper: 'Insurance' }], done: ['SUSPENDED', 'BLACKLISTED'], roles: ['PROCUREMENT'] },
  vendors: { group: 'Suppliers', fields: [{ field: 'complianceExpiry', paper: 'Compliance papers' }], done: ['SUSPENDED', 'BLACKLISTED'], roles: ['PROCUREMENT'] },
  equipment: { group: 'Plant and vehicles', fields: [{ field: 'insuranceExpiry', paper: 'Insurance or licence' }], done: ['DISPOSED'], roles: ['PLANT_MANAGER'] },
  certifications: { group: 'Staff certificates', fields: [{ field: 'expiryDate', paper: '' }], done: ['SUSPENDED'], roles: ['HR_MANAGER', 'SAFETY_OFFICER'] },
  permits: { group: 'Permits', fields: [{ field: 'expiryDate', paper: '' }], done: ['CLOSED'], roles: ['SAFETY_OFFICER'] },
};
export const PAPER_RESOURCES = Object.keys(SOURCES);
export const PAPER_GROUPS = PAPER_RESOURCES.map(r => SOURCES[r].group);
const KEYS = Array.from(new Set(PAPER_RESOURCES.flatMap(r => SOURCES[r].fields.map(f => f.field))));

/** Database filters: rows with any expiry date, or with one between two days. */
export const paperFilter = `${KEYS.map(k => `data->>${k}.not.is.null`).join(',')},data->>type.eq."Company paper",status.in.(EXPIRED,EXPIRING)`;
export const paperDateFilter = (from: string, to: string) => KEYS.map(k => `and(data->>${k}.gte.${from},data->>${k}.lte.${to})`).join(',');

export type Paper = {
  key: string; resource: string; id: string; field: string; group: string;
  /** What it is, and whose. */ paper: string; holder: string; number: string;
  expires: string; /** Days left; below zero once it has run out. */ days: number | null; state: 'expired' | 'soon' | 'ok' | 'none';
};
const text = (v: unknown) => String(v ?? '').trim();
export const daysLeft = (expires: string, today: string) => Math.round((Date.parse(`${expires}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);

export function papersOf(resource: string, row: Row, today: string, people: Map<string, string> = new Map()): Paper[] {
  const source = SOURCES[resource]; if (!source || source.done.includes(text(row.status).toUpperCase())) return [];
  return source.fields.flatMap(({ field, paper }) => {
    const expires = text(row[field]).slice(0, 10), dated = /^\d{4}-\d{2}-\d{2}$/.test(expires);
    // Someone may have marked it as expired without giving a date.
    const marked = !dated && ['EXPIRED', 'EXPIRING'].includes(text(row.status).toUpperCase()) ? text(row.status).toUpperCase() : '';
    if (!dated && !marked && !(resource === 'documents' && row.type === 'Company paper')) return [];
    const days = dated ? daysLeft(expires, today) : null, name = text(row.name) || text(row.title) || text(row.number);
    return [{ key: `${resource}:${row.id}:${field}`, resource, id: String(row.id), field, group: source.group, paper: paper || name,
      holder: paper ? name : resource === 'certifications' ? people.get(text(row.employeeId)) || '' : '', number: resource === 'documents' ? text(row.drawingNo) : text(row.referenceNo),
      expires: dated ? expires : '', days, state: marked ? marked === 'EXPIRED' ? 'expired' : 'soon' : days === null ? 'none' : days < 0 ? 'expired' : days <= SOON_DAYS ? 'soon' : 'ok' } as Paper];
  });
}
export const needsRenewal = (p: Paper) => p.state === 'expired' || p.state === 'soon';
export const sortPapers = (rows: Paper[]) => [...rows].sort((a, b) => (a.days ?? 1e9) - (b.days ?? 1e9) || a.paper.localeCompare(b.paper));

export function timeLeft(days: number | null, state?: Paper['state']): string {
  if (days === null) return state === 'expired' ? 'Marked as expired' : state === 'soon' ? 'Marked as expiring' : 'No expiry date';
  const n = Math.abs(days), said = `${n} ${n === 1 ? 'day' : 'days'}`;
  return days === 0 ? 'Runs out today' : days < 0 ? `Ran out ${said} ago` : days <= 60 ? `${said} left` : `${Math.floor(days / 30)} months left`;
}
export function paperHeadline(rows: Paper[]): string {
  const out = rows.filter(p => p.state === 'expired').length, soon = rows.length - out, s = (n: number) => n === 1 ? 'paper' : 'papers';
  if (!out) return `${soon} ${s(soon)} ${soon === 1 ? 'runs' : 'run'} out within ${SOON_DAYS} days`;
  return `${out} ${s(out)} ${out === 1 ? 'has' : 'have'} run out${soon ? ` and ${soon} ${soon === 1 ? 'runs' : 'run'} out soon` : ''}`;
}
/** For a subcontractor: which of their papers have run out, or nothing. */
export function expiredPapers(firm: Row | null | undefined, today: string): string | undefined {
  const out = firm ? papersOf('subcontractors', { ...firm, status: '' }, today).filter(p => p.state === 'expired') : [];
  if (!out.length) return undefined;
  return out.length === 1 ? `Their ${out[0].paper.toLowerCase()} has run out` : `Their ${out.map(p => p.paper.toLowerCase()).join(' and ')} have run out`;
}

export type PaperNotice = { orgId: string; roles: string[]; title: string; body: string; kind: 'WARNING' | 'ALERT'; href: string; eventKey: string };
/** One notice a month before, one a week before and one when it has run out. */
export function paperNotice(orgId: string, p: Paper): PaperNotice | null {
  if (p.days === null || p.days > SOON_DAYS || p.days < -JUST_EXPIRED_DAYS) return null;
  const stage = p.days < 0 ? 'expired' : p.days <= 7 ? 'week' : 'month', whose = p.holder ? ` for ${p.holder}` : '';
  return { orgId, roles: ['OWNER', 'ADMIN', ...SOURCES[p.resource].roles], title: p.days < 0 ? 'A paper has run out' : 'A paper is running out', body: `${p.paper}${whose}: ${timeLeft(p.days).toLowerCase()}.`, kind: p.days < 0 ? 'ALERT' : 'WARNING',
    // HR has staff certificates, but not the list of company papers.
    href: p.resource === 'certifications' ? '/m/certifications' : '/papers', eventKey: `paper:${stage}:${p.key}:${p.expires}` };
}

/** Papers builders are usually asked for. Only suggestions: any name can be typed. */
export const paperIdeas = (zimbabwe: boolean): string[] => zimbabwe
  ? ['Tax clearance (ITF263)', 'PRAZ registration', 'NSSA clearance', 'Contractor registration', 'CIFOZ membership', 'Contractors all risks insurance', 'Public liability insurance', 'Company registration']
  : ['Tax clearance', 'Contractor registration', 'Social security clearance', 'Workers’ compensation', 'Contractors all risks insurance', 'Public liability insurance', 'Company registration'];
