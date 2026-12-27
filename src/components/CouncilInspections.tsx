'use client';
/* The council's inspections on a job: which stage is next, when the inspector
 * comes and what must be fixed. One quiet line until someone sets it up. */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Drawer, Field, Icon } from './ui';
import ActionMenu, { type MenuAction } from './ActionMenu';
import { useToast } from './Providers';
import { apiSend, orgApi } from '@/lib/client';
import { COUNCIL_PRESETS, MAX_STAGES, councilOf, notPassedBefore, passedCount, stageState, type Council, type CouncilStage } from '@/lib/council';
import { date } from '@/lib/format';
import { localDay } from '@/lib/quote-studio';
import { userMessage } from '@/lib/user-message';

type Props = { org: string; project: Record<string, any>; canEdit: boolean };
type Open = { kind: 'setup' } | { kind: 'book' | 'result'; stage: CouncilStage } | null;
const Problem = ({ text }: { text: string }) => text ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200">{text}</p> : null;

export default function CouncilInspections({ org, project, canEdit }: Props) {
  const [open, setOpen] = useState<Open>(null), qc = useQueryClient(), toast = useToast(), today = localDay();
  const council = councilOf(project);
  async function save(body: object, done: string) {
    await apiSend(orgApi(org, `projects/${project.id}/council`), 'POST', body);
    await qc.invalidateQueries(); setOpen(null); toast.push({ tone: 'success', title: done });
  }
  const clear = (s: CouncilStage) => save({ action: 'clear', stage: s.id }, `${s.name} cleared`).catch(e => toast.push({ tone: 'error', title: 'Could not clear it', description: userMessage(e, 'Please try again.') }));
  if (!council) return canEdit ? <><Card className="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-5"><p className="min-w-0 text-sm"><span className="font-semibold text-ink-900 dark:text-white">Council inspections</span> <span className="muted">Does the council inspect this job? Keep the stages and visits here.</span></p><Button size="sm" onClick={() => setOpen({ kind: 'setup' })}>Set up</Button></Card>
    {open && <Setup council={null} onClose={() => setOpen(null)} save={save}/>}</> : null;
  const next = council.stages.find(s => s.result !== 'PASSED');
  return <section data-testid="council"><div className="mb-2.5 flex items-start justify-between gap-3"><div><h2 className="text-[17px] font-semibold text-ink-900 dark:text-white">Council inspections</h2><p className="text-[13px] muted">{[council.authority, next ? `${passedCount(council)} of ${council.stages.length} passed` : 'All stages passed'].filter(Boolean).join(' · ')}</p></div>
    {canEdit && <Button size="sm" onClick={() => setOpen({ kind: 'setup' })}>Change stages</Button>}</div>
    <Card className="divide-y divider">{council.stages.map((s, i) => {
      const state = stageState(s, today), ready = ['today', 'waiting'].includes(state.kind);
      const detail = state.kind === 'passed' || state.kind === 'failed' ? date(s.on) : s.booked ? `Visit on ${date(s.booked)}` : '';
      const items: MenuAction[] = [
        ...(state.kind !== 'passed' && s !== next ? [{ label: s.booked ? 'Change the visit date' : 'Book a visit', icon: 'Calendar', onSelect: () => setOpen({ kind: 'book', stage: s }) }] : s.booked ? [{ label: 'Change the visit date', icon: 'Calendar', onSelect: () => setOpen({ kind: 'book', stage: s }) }] : []),
        ...(s.result || !ready ? [{ label: s.result ? 'Correct the result' : 'Record the result', icon: 'ClipboardCheck', onSelect: () => setOpen({ kind: 'result', stage: s }) }] : []),
        ...(s.result || s.booked ? [{ label: s.result ? 'Clear the result' : 'Cancel the visit', icon: 'RotateCcw', onSelect: () => void clear(s) }] : []),
      ];
      return <div key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm sm:px-5">
        <span aria-hidden="true" className="w-5 shrink-0 text-center tabular-nums muted">{state.kind === 'passed' ? <Icon name="CheckCircle2" size={18} className="text-emerald-600"/> : i + 1}</span>
        <span className="min-w-0 basis-[calc(100%-2.25rem)] sm:flex-1 sm:basis-0"><span className="font-medium text-ink-900 dark:text-white">{s.name}</span>{(detail || s.fails) && <span className="block text-[13px] muted">{[detail, s.fails && state.kind !== 'failed' ? `failed ${s.fails === 1 ? 'once' : `${s.fails} times`} before` : ''].filter(Boolean).join(' · ')}</span>}
          {s.note && state.kind !== 'passed' && <span className="mt-0.5 block break-words text-[13px] text-red-700 dark:text-red-300">To fix: {s.note}</span>}{s.note && state.kind === 'passed' && <span className="mt-0.5 block break-words text-[13px] muted">{s.note}</span>}</span>
        <span className="pl-9 sm:pl-0"><Badge tone={state.tone}>{state.label}</Badge></span>
        {canEdit && <span className="ml-auto flex items-center gap-1 sm:ml-0">{ready ? <Button size="sm" onClick={() => setOpen({ kind: 'result', stage: s })}>Record result</Button> : s === next && !s.booked ? <Button size="sm" onClick={() => setOpen({ kind: 'book', stage: s })}>{state.kind === 'failed' ? 'Book again' : 'Book visit'}</Button> : null}
          <ActionMenu variant="ghost" label={`More for ${s.name}`} title={s.name} items={items}/></span>}
      </div>; })}</Card>
    {open?.kind === 'setup' && <Setup council={council} onClose={() => setOpen(null)} save={save}/>}
    {open && open.kind !== 'setup' && <Visit key={`${open.kind}-${open.stage.id}`} council={council} stage={open.stage} kind={open.kind} onClose={() => setOpen(null)} save={save}/>}
  </section>;
}

type Save = (body: object, done: string) => Promise<void>;
function useSave(save: Save) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  return { busy, error, setError, run: async (body: object, done: string) => { setBusy(true); setError(''); try { await save(body, done); } catch (e: any) { setError(userMessage(e, 'This could not be saved. Please try again.')); setBusy(false); } } };
}

function Setup({ council, onClose, save }: { council: Council | null; onClose: () => void; save: Save }) {
  const { busy, error, run } = useSave(save), [authority, setAuthority] = useState(council?.authority || '');
  const fresh = (names: readonly string[]) => names.map(name => ({ id: '', name }));
  const [preset, setPreset] = useState<string>(council ? '' : COUNCIL_PRESETS[0].id);
  const [stages, setStages] = useState<{ id: string; name: string; result?: string }[]>(council ? council.stages : fresh(COUNCIL_PRESETS[0].stages));
  const started = !!council?.stages.some(s => s.result || s.booked);
  const filled = stages.filter(s => s.name.trim());
  return <Drawer open onClose={() => !busy && onClose()} title="Council inspections" subtitle={council ? 'Change the stages for this job' : 'Choose the stages your council inspects'}
    footer={<div className="flex flex-wrap justify-end gap-2"><Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!council && !filled.length} onClick={() => void run({ action: 'setup', authority, stages: stages.map(({ id, name }) => ({ id, name })) }, council ? filled.length ? 'Stages saved' : 'Council inspections turned off for this job' : 'Council inspections are ready')}>{council && !filled.length ? 'Turn off for this job' : 'Save'}</Button></div>}>
    <div className="space-y-5 p-4 text-[14px]"><Problem text={error}/>
      <Field label="Council" fieldKey="authority" hint="For example, City of Harare or Mutare City Council."><input className="input text-[14px]" maxLength={80} value={authority} onChange={e => setAuthority(e.target.value)}/></Field>
      {!started && <fieldset><legend className="label">Start from</legend><div className="grid gap-2 sm:grid-cols-2">{COUNCIL_PRESETS.map(p => <label key={p.id} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${preset === p.id ? 'border-brand-500' : 'divider'}`}><input type="radio" name="preset" className="mt-1" checked={preset === p.id} onChange={() => { setPreset(p.id); setStages(fresh(p.stages)); }}/><span><span className="font-medium text-ink-900 dark:text-white">{p.label}</span><span className="block text-[13px] muted">{p.hint}</span></span></label>)}</div></fieldset>}
      <div><p className="label">Stages, in order</p><div className="space-y-2">{stages.map((s, i) => <div key={i} className="flex items-center gap-2"><span aria-hidden="true" className="w-5 shrink-0 text-center tabular-nums muted">{i + 1}</span><input aria-label={`Stage ${i + 1}`} className="input min-w-0 flex-1 text-[14px]" maxLength={80} value={s.name} onChange={e => setStages(x => x.map((o, n) => n === i ? { ...o, name: e.target.value } : o))}/>
        {s.result ? <span className="w-10"/> : <Button size="icon" variant="ghost" icon="X" aria-label={`Remove stage ${i + 1}`} onClick={() => setStages(x => x.filter((_, n) => n !== i))}/>}</div>)}</div>
        {stages.length < MAX_STAGES && <Button size="sm" icon="Plus" className="mt-3" onClick={() => setStages(x => [...x, { id: '', name: '' }])}>Add a stage</Button>}</div>
      <p className="muted">Councils differ. Check the list with yours and change it here.</p>
    </div></Drawer>;
}

function Visit({ council, stage, kind, onClose, save }: { council: Council; stage: CouncilStage; kind: 'book' | 'result'; onClose: () => void; save: Save }) {
  const { busy, error, setError, run } = useSave(save), book = kind === 'book', today = localDay();
  const [day, setDay] = useState(book ? stage.booked || '' : stage.on || (stage.booked && stage.booked <= today ? stage.booked : today));
  const [result, setResult] = useState<string>(book ? '' : stage.result || ''), [note, setNote] = useState(!book && stage.result ? stage.note || '' : '');
  const waiting = notPassedBefore(council, stage.id), failed = result === 'FAILED';
  const go = () => {
    if (!day) return setError('Choose a date.');
    if (!book && !result) return setError('Choose passed or failed.');
    if (failed && !note.trim()) return setError('Write what the inspector wants fixed.');
    void run(book ? { action: 'book', stage: stage.id, date: day } : { action: 'result', stage: stage.id, result, date: day, note }, book ? `Visit booked for ${date(day)}` : `${stage.name}: ${failed ? 'failed' : 'passed'}`);
  };
  return <Drawer open onClose={() => !busy && onClose()} title={book ? 'Book a visit' : 'Record the result'} subtitle={stage.name}
    footer={<div className="flex flex-wrap justify-end gap-2"><Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={go}>Save</Button></div>}>
    <div className="space-y-4 p-4 text-[14px]"><Problem text={error}/>
      {waiting.length > 0 && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-100">{waiting[0].name}{waiting.length > 1 ? ` and ${waiting.length - 1} other earlier ${waiting.length === 2 ? 'stage have' : 'stages have'}` : ' has'} not passed yet. Councils usually want each stage approved before the next.</p>}
      {!book && <fieldset><legend className="label">Result</legend><div className="grid grid-cols-2 gap-2">{[['PASSED', 'Passed'], ['FAILED', 'Failed']].map(([v, l]) => <label key={v} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 ${result === v ? 'border-brand-500' : 'divider'}`}><input type="radio" name="result" checked={result === v} onChange={() => { setResult(v); setError(''); }}/><span className="font-medium">{l}</span></label>)}</div></fieldset>}
      <Field label={book ? 'Date of the visit' : 'Date of the inspection'} fieldKey="day"><input className="input text-[14px]" type="date" max={book ? undefined : today} value={day} onChange={e => { setDay(e.target.value); setError(''); }}/></Field>
      {!book && <Field label={failed ? 'What must be fixed' : 'Notes'} required={failed} fieldKey="note" hint={failed ? 'Owners and the job manager get a notice.' : 'Optional. For example, the inspector’s name.'}><textarea className="input min-h-24 text-[14px]" maxLength={500} value={note} onChange={e => { setNote(e.target.value); setError(''); }}/></Field>}
      {book && <p className="muted">Myla does not contact the council. Book with them first, then keep the date here. You are reminded the day before.</p>}
    </div></Drawer>;
}
