/* Changes to a quotation's lines and sections. Each returns a new list. */
import type { QuoteLine } from './quote-studio';
import { emptyQuoteLine } from './quote-studio';
import { groupSections, round2, round4 } from './quote-pricing';

const name = (v: unknown) => String(v ?? '').trim();
const inSection = (l: QuoteLine, section: string) => name(l.section) === section;
const place = (l: QuoteLine, section: string): QuoteLine => { const { section: _old, ...rest } = l; return section ? { ...rest, section } : rest; };
/** Lines of one section stay together, in the order the sections first appear. */
const regroup = (lines: QuoteLine[]) => groupSections(lines).flatMap(s => s.rows.map(r => r.line));

export function updateLine(lines: QuoteLine[], i: number, patch: Partial<QuoteLine>): QuoteLine[] {
  return lines.map((l, j) => {
    if (j !== i) return l;
    const next = { ...l, ...patch };
    // A typed unit cost replaces its working, or the two would disagree.
    if ('unitPrice' in patch && !('buildUp' in patch)) delete next.buildUp;
    if (next.buildUp) next.unitPrice = round4(Object.values(next.buildUp).reduce((t, v) => t + (Number(v) || 0), 0));
    const qty = Math.max(0, Number(next.qty) || 0), unitPrice = Math.max(0, Number(next.unitPrice) || 0);
    return { ...next, qty, unitPrice, total: round2(qty * unitPrice) };
  });
}
export function addLine(lines: QuoteLine[], section: string): QuoteLine[] {
  const last = lines.reduce((at, l, i) => (inSection(l, section) ? i : at), -1);
  const line = place(emptyQuoteLine('materials'), section);
  return last < 0 ? [...lines, line] : [...lines.slice(0, last + 1), line, ...lines.slice(last + 1)];
}
/** A copy is a new line of ours, so it gives up its place in the client's file. */
export function copyLine(lines: QuoteLine[], i: number): QuoteLine[] {
  const { source: _place, itemNo: _no, ...copy } = lines[i];
  return [...lines.slice(0, i + 1), copy, ...lines.slice(i + 1)];
}
export const removeLine = (lines: QuoteLine[], i: number) => lines.filter((_, j) => j !== i);
/** Moves a line up or down among the lines of its own section. */
export function moveLine(lines: QuoteLine[], i: number, dir: -1 | 1): QuoteLine[] {
  const own = lines.map((l, j) => j).filter(j => inSection(lines[j], name(lines[i].section)));
  const j = own[own.indexOf(i) + dir];
  if (j === undefined) return lines;
  const next = [...lines]; [next[i], next[j]] = [next[j], next[i]]; return next;
}
export const moveToSection = (lines: QuoteLine[], i: number, section: string) => regroup(lines.map((l, j) => (j === i ? place(l, section) : l)));

export const sectionNames = (lines: QuoteLine[]) => groupSections(lines).map(s => s.name);
/** Sections are told apart by name, so two cannot share one. */
export function sectionNameProblem(lines: QuoteLine[], wanted: string, current?: string): string {
  const v = name(wanted);
  if (!v) return 'Give the section a name.';
  if (v.length > 120) return 'Use a name of up to 120 characters.';
  if (sectionNames(lines).some(s => s !== current && s.toLowerCase() === v.toLowerCase())) return 'There is already a section with this name.';
  return '';
}
export const addSection = (lines: QuoteLine[], section: string) => {
  // The empty line a new quotation starts with becomes the first section.
  const blank = lines.length === 1 && !name(lines[0].section) && !name(lines[0].description) && !lines[0].unitPrice;
  return [...(blank ? [] : lines), place(emptyQuoteLine('materials'), name(section))];
};
export const renameSection = (lines: QuoteLine[], from: string, to: string) => lines.map(l => (inSection(l, from) ? place(l, name(to)) : l));
export const removeSection = (lines: QuoteLine[], section: string) => lines.filter(l => !inSection(l, section));
export function moveSection(lines: QuoteLine[], section: string, dir: -1 | 1): QuoteLine[] {
  const groups = groupSections(lines), i = groups.findIndex(g => g.name === section), j = i + dir;
  if (i < 0 || j < 0 || j >= groups.length) return lines;
  [groups[i], groups[j]] = [groups[j], groups[i]];
  return groups.flatMap(g => g.rows.map(r => r.line));
}
