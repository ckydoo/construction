/* The council's building inspections on one job. Off until someone sets them up,
 * so jobs that need none stay as they were. Kept on the job itself, because every
 * company has jobs but not every company uses the permits list. Pure. */
type Row = Record<string, any>;
export type CouncilStage = { id: string; name: string; /** The visit that is booked. */ booked?: string; result?: 'PASSED' | 'FAILED'; on?: string; note?: string; /** Times it has failed. */ fails?: number };
export type Council = { authority: string; stages: CouncilStage[] };

/** The stages on the City of Harare inspection form, and the four visits its reforms combine them into. */
export const COUNCIL_PRESETS = [
  { id: 'seven', label: 'Seven stages', hint: 'One visit for each stage', stages: ['Siting and trenches', 'Damp proof course (DPC)', 'Lintel level', 'Wall plate level', 'Roof trusses', 'Open drain test', 'Final inspection'] },
  { id: 'four', label: 'Four visits', hint: 'Stages combined, as in Harare’s newer rules', stages: ['Siting and foundations', 'DPC, lintel and wall plate', 'Roof trusses', 'Open drain test and final inspection'] },
] as const;
export const MAX_STAGES = 20;

const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
export const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toJSON()?.slice(0, 10) === v;

export function councilOf(project: Row | null | undefined): Council | null {
  try {
    const x = JSON.parse(String(project?.council || 'null'));
    return Array.isArray(x?.stages) && x.stages.length ? { authority: String(x.authority || ''), stages: x.stages } : null;
  } catch { return null; }
}

export type CouncilChange =
  | { action: 'setup'; authority?: unknown; stages: unknown }
  | { action: 'book'; stage: unknown; date: unknown }
  | { action: 'result'; stage: unknown; result: unknown; date: unknown; note?: unknown }
  | { action: 'clear'; stage: unknown };
/** The new list, or the reason it cannot be saved. `today` may be a day ahead of the server for the person. */
export function changeCouncil(current: Council | null, change: CouncilChange, latest: string, newId: () => string): { council: Council | null } | { error: string } {
  if (change.action === 'setup') {
    const kept = new Map((current?.stages || []).map(s => [s.id, s])), used = new Set<string>(), stages: CouncilStage[] = [];
    for (const x of Array.isArray(change.stages) ? change.stages : []) {
      const name = text(x?.name, 80); if (!name) continue;
      const old = kept.get(String(x?.id || ''));
      stages.push(old && !used.has(old.id) ? { ...old, name } : { id: newId(), name });
      used.add(stages[stages.length - 1].id);
    }
    if (stages.length > MAX_STAGES) return { error: `Use no more than ${MAX_STAGES} stages.` };
    const lost = (current?.stages || []).find(s => s.result && !used.has(s.id));
    if (lost) return { error: `${lost.name} already has a result, so it cannot be removed. Clear the result first.` };
    return { council: stages.length ? { authority: text(change.authority, 80), stages } : null };
  }
  const stage = current?.stages.find(s => s.id === change.stage);
  if (!current || !stage) return { error: 'This stage is no longer on the job. Refresh and try again.' };
  let next: CouncilStage;
  if (change.action === 'book') {
    if (stage.result === 'PASSED') return { error: `${stage.name} has already passed.` };
    if (!isDay(change.date)) return { error: 'Choose the date of the visit.' };
    next = { ...stage, booked: change.date, result: undefined, on: undefined };
  } else if (change.action === 'result') {
    if (change.result !== 'PASSED' && change.result !== 'FAILED') return { error: 'Choose passed or failed.' };
    if (!isDay(change.date)) return { error: 'Choose the date of the inspection.' };
    if (change.date > latest) return { error: 'The inspection date cannot be in the future.' };
    const note = text(change.note, 500), failed = change.result === 'FAILED';
    if (failed && !note) return { error: 'Write what the inspector wants fixed.' };
    // Correcting a failure that was just recorded does not count as a second one.
    const before = (stage.fails || 0) - (stage.result === 'FAILED' ? 1 : 0);
    next = { ...stage, booked: undefined, result: change.result, on: change.date, note: note || undefined, fails: before + (failed ? 1 : 0) || undefined };
  } else next = { id: stage.id, name: stage.name };
  return { council: { ...current, stages: current.stages.map(s => s === stage ? next : s) } };
}

export type StageState = { kind: 'todo' | 'booked' | 'today' | 'waiting' | 'passed' | 'failed'; label: string; tone: string };
export function stageState(s: CouncilStage, today: string): StageState {
  if (s.result === 'PASSED') return { kind: 'passed', label: 'Passed', tone: 'green' };
  if (s.result === 'FAILED') return { kind: 'failed', label: 'Failed', tone: 'red' };
  if (!s.booked) return { kind: 'todo', label: 'Not booked', tone: 'slate' };
  if (s.booked === today) return { kind: 'today', label: 'Visit today', tone: 'amber' };
  return s.booked < today ? { kind: 'waiting', label: 'Result not recorded', tone: 'amber' } : { kind: 'booked', label: 'Booked', tone: 'blue' };
}
export const passedCount = (c: Council) => c.stages.filter(s => s.result === 'PASSED').length;
/** Stages before this one that have not passed. Work should not go past them. */
export const notPassedBefore = (c: Council, id: string) => c.stages.slice(0, Math.max(0, c.stages.findIndex(s => s.id === id))).filter(s => s.result !== 'PASSED');

export type CouncilAlert = { stage: CouncilStage; kind: 'failed' | 'waiting' | 'today' | 'tomorrow'; title: string; detail: string };
/** What someone should do now, worst first. */
export function councilAlerts(project: Row, today: string): CouncilAlert[] {
  const c = councilOf(project); if (!c || ['CLOSED', 'CANCELLED'].includes(String(project.status || '').toUpperCase())) return [];
  const next = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10), out: CouncilAlert[] = [];
  for (const stage of c.stages) {
    const { kind } = stageState(stage, today);
    if (kind === 'failed') out.push({ stage, kind, title: `Fix and book again: ${stage.name}`, detail: `Failed the council inspection. ${stage.note || ''}`.trim() });
    else if (kind === 'waiting') out.push({ stage, kind, title: `Record the council’s result: ${stage.name}`, detail: 'The visit date has passed' });
    else if (kind === 'today') out.push({ stage, kind, title: `Council inspection today: ${stage.name}`, detail: c.authority });
    else if (stage.booked === next) out.push({ stage, kind: 'tomorrow', title: `Council inspection tomorrow: ${stage.name}`, detail: c.authority });
  }
  const order = ['failed', 'waiting', 'today', 'tomorrow'];
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}
