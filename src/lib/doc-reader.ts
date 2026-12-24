/* Reads a person's files with the AI service: each part on its own, several at a
 * time, then puts the lines back together. Saves nothing. */
import type { AuthCtx } from './auth';
import { buildScope, rowsForScoped } from './access';
import { MylaServiceError, mylaServiceFailure } from './ask-myla';
import { canRead } from './catalog';
import { resourceFullyEnabled } from './module-visibility';
import { supabaseAdmin, supabaseEnv } from './supabase';
import { DocError, openDocs, type Content, type DocFile, type DocPart } from './doc-parts';
import { ANSWER_PROMPT, READ_SCHEMA, lineFacts, mergeParts, parsePart, readPrompt, sameName, type DocFileRef, type DocRead, type RawPart } from './doc-read';

export const READ_MS = 280_000;
const AT_ONCE = 6;
class TooLong extends Error {}

/** One document counts as one request against the company's daily allowance. */
async function reserve(a: AuthCtx) {
  const { data, error } = await supabaseAdmin().rpc('reserve_ai_quotation', { p_org: a.orgId, p_user: a.userId });
  if (error) throw new MylaServiceError(mylaServiceFailure(503, { error: 'AI usage controls are not ready.' }), 503);
  if (data !== true) throw new MylaServiceError(mylaServiceFailure(429), 429);
}
async function send(a: AuthCtx, system: string, content: Content[], ends: number, stop: AbortSignal, schema?: unknown): Promise<string> {
  const { url, serviceKey } = supabaseEnv(); if (!url || !serviceKey) throw new MylaServiceError(mylaServiceFailure(503), 503);
  const left = ends - Date.now(); if (left < 5000) throw new MylaServiceError(mylaServiceFailure(502, { code: 'MYLA_PROVIDER_TIMEOUT' }), 502);
  let response: Response;
  try {
    response = await fetch(`${url}/functions/v1/ai-quotation`, { method: 'POST', headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey, 'Content-Type': 'application/json' }, cache: 'no-store',
      body: JSON.stringify({ task: 'read', orgId: a.orgId, userId: a.userId, ...(schema ? { schema } : {}), messages: [{ role: 'system', content: system }, { role: 'user', content }] }), signal: AbortSignal.any([stop, AbortSignal.timeout(Math.min(left, 148_000))]) });
  } catch { throw new MylaServiceError(mylaServiceFailure(502), 502); }
  const body = await response.json().catch(() => null);
  if (response.ok && typeof body?.text === 'string') return body.text;
  if (body?.code === 'MYLA_PART_TOO_LONG') throw new TooLong();
  // Status only: never log what the document says.
  const failure = mylaServiceFailure(response.ok ? 502 : response.status, body); console.error('myla_read_failed', { status: response.status, code: failure.code });
  throw new MylaServiceError(failure, 502);
}

export async function askDocs(a: AuthCtx, files: DocFile[], question: string, stop: AbortSignal, ends = Date.now() + 60_000): Promise<string> {
  const { whole, shortened } = await openDocs(files);
  return answer(a, whole, shortened, question, stop, ends);
}
async function answer(a: AuthCtx, whole: Content[], shortened: boolean, question: string, stop: AbortSignal, ends: number) {
  const said = (await send(a, ANSWER_PROMPT, [...whole, { type: 'text', text: `${shortened ? '[Only the first part of this long document is included. Say so if it matters.]\n' : ''}The message: ${question}` }], ends, stop)).trim().slice(0, 6000);
  return shortened ? `${said}\n\nThis document is long, so I answered from its first pages only.` : said;
}

export async function readDocs({ a, files, refs, question, stop, step }: { a: AuthCtx; files: DocFile[]; refs: DocFileRef[]; question: string; stop: AbortSignal; step: (text: string) => void }): Promise<{ read: DocRead; answer: string }> {
  const ends = Date.now() + READ_MS;
  step(files.length === 1 ? `Opening ${files[0].name}` : `Opening ${files.length} files`);
  const { parts, exact, whole, shortened } = await openDocs(files);
  await reserve(a);
  const total = parts.length;
  step(exact ? 'Reading every row' : total === 1 ? 'Reading the document' : `Reading ${total} parts of the document`);
  const system = readPrompt(a.org.name || 'the company'), done: (RawPart[] | null)[] = Array(total).fill(null), missed: string[] = [];
  let problem: unknown, finished = 0;
  async function one(part: DocPart, label: string): Promise<RawPart[]> {
    for (let tries = 0; ; tries++) {
      try {
        const ask = exact ? 'These are the first rows. Return an empty list for lines; the rows are read separately. Fill in the other fields.' : 'Copy every line in this part.';
        return [parsePart(await send(a, system, [{ type: 'text', text: `${label}. ${ask}` }, part.content], ends, stop, READ_SCHEMA))];
      } catch (e) {
        if (stop.aborted) throw e;
        if (e instanceof TooLong) {
          if (!part.split) throw e;
          const out: RawPart[] = [];
          for (const p of await part.split()) { try { out.push(...await one(p, p.where)); } catch (x) { problem = x; missed.push(p.where); } }
          return out;
        }
        // An answer that is not valid is worth one more try. A refused account is not.
        if (tries || e instanceof MylaServiceError && !['MYLA_INCOMPLETE', 'MYLA_PROVIDER_TIMEOUT', 'MYLA_PROVIDER_UNAVAILABLE', 'MYLA_SERVICE'].includes(e.body.code)) throw e;
      }
    }
  }
  const queue = parts.map((p, i) => ({ p, i }));
  const wanted = question ? answer(a, whole, shortened, question, stop, ends).catch(() => '') : Promise.resolve('');
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, total) }, async () => {
    for (let job = queue.shift(); job && !stop.aborted; job = queue.shift()) {
      try { done[job.i] = await one(job.p, total > 1 ? `Part ${job.i + 1} of ${total}: ${job.p.where}` : job.p.where); }
      catch (e) { problem = e; if (!exact) missed.push(job.p.where); }
      if (total > 1 && ++finished < total) step(`Read ${finished} of ${total} parts`);
    }
  }));
  if (stop.aborted) throw new DocError('Stopped.');
  const read = done.flatMap(x => x || []);
  if (!read.length && !exact) throw problem instanceof MylaServiceError ? problem : new DocError('Myla could not read this document. If it is a photo, take it again in good light with the whole page in view.');
  step('Checking the figures');
  const names = parts.map(p => p.where), merged = mergeParts(exact ? read.map(p => ({ ...p, lines: [] })) : read, missed.sort((x, y) => names.findIndex(n => x.startsWith(n)) - names.findIndex(n => y.startsWith(n))));
  const result: DocRead = { ...merged, files: refs };
  if (exact) Object.assign(result, lineFacts(exact.lines), {
    lines: exact.lines, layout: exact.layout, kind: result.kind === 'other' ? 'boq' : result.kind,
    checks: [...exact.leftOut.map(l => ({ title: `${l.where} was left out`, detail: `${l.text ? `${l.text}. ` : ''}${l.why}` })), ...exact.check.map(({ title, detail }) => ({ title, detail }))],
  });
  Object.assign(result, await knownNames(a, result).catch(() => ({})));
  return { read: result, answer: await wanted };
}
/** The client or supplier the document names, when the person can already open that record. */
async function knownNames(a: AuthCtx, d: DocRead): Promise<{ clientId?: string; vendorId?: string }> {
  const scope = await buildScope(a), can = (r: string) => resourceFullyEnabled(a.config, r) && canRead(a.role, r);
  const find = async (r: string, name: string) => name && can(r) ? sameName(name, await rowsForScoped(a, scope, r) as any[]) : undefined;
  const theirs = d.kind === 'supplier_quotation' || d.kind === 'supplier_bill' || d.kind === 'receipt';
  if (theirs) return { vendorId: await find('vendors', d.from) };
  return { clientId: (d.kind === 'boq' ? await find('clients', d.from) : undefined) || await find('clients', d.to) };
}
