import { NextResponse } from 'next/server';
import { apiAuth, type AuthCtx } from '@/lib/auth';
import { buildScope } from '@/lib/access';
import { billingGuard } from '@/lib/guard';
import { isExternal } from '@/lib/catalog';
import { mylaResources } from '@/lib/ask-myla';
import { answerBasis, MylaServiceError } from '@/lib/myla-agent';
import { CHAT_ID as ID, saveTurn } from '@/lib/myla-chats';
import { visibleAttachment } from '@/lib/file-access';
import { storageBucket } from '@/lib/files';
import { supabase } from '@/lib/supabase';
import { DocError, type DocFile } from '@/lib/doc-parts';
import { docAnswer, docFileProblem, MAX_DOC_BYTES, MAX_DOC_FILES, type DocFileRef, type DocRead } from '@/lib/doc-read';
import { readDocs } from '@/lib/doc-reader';

export const runtime = 'nodejs';
export const maxDuration = 300;
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
/** Reads files and returns what is in them. Files come as ids when they are kept in
 * Documents, or in the request itself when the person's role cannot keep them. */
export async function POST(req: Request, { params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const a = await apiAuth(org); if (!a) return reply({ error: 'Unauthorized' }, 401);
  if (isExternal(a.role) || !mylaResources(a.role, a.config).length) return reply({ error: 'Your role cannot use Myla to read documents.' }, 403);
  const billing = billingGuard(a, { write: true }); if (billing) return billing;
  if (a.temporaryPassword) return reply({ error: 'Change your temporary password before asking Myla.' }, 403);
  let b: any, sent: File[] = [];
  try {
    if (req.headers.get('content-type')?.includes('multipart/')) { const form = await req.formData(); sent = form.getAll('file').filter((f): f is File => f instanceof File); b = JSON.parse(String(form.get('request') || '{}')); }
    else b = await req.json();
  } catch { return reply({ error: 'Invalid request' }, 400); }
  const question = typeof b?.question === 'string' ? b.question.trim() : '', ids: string[] = Array.isArray(b?.fileIds) ? b.fileIds : [];
  if (question.length > 1900 || ids.some(x => typeof x !== 'string' || !ID.test(x)) || ids.length + sent.length < 1 || ids.length + sent.length > MAX_DOC_FILES || (ids.length && sent.length)) return reply({ error: `Choose up to ${MAX_DOC_FILES} files.` }, 400);
  const keep = b.chat !== undefined, chatId = typeof b.chat === 'string' && ID.test(b.chat) ? b.chat as string : null;
  if (keep && b.chat !== null && !chatId) return reply({ error: 'Invalid request' }, 400);

  const stop = new AbortController(), text = new TextEncoder();
  return new Response(new ReadableStream({
    async start(out) {
      const send = (value: unknown) => { if (!stop.signal.aborted) try { out.enqueue(text.encode(JSON.stringify(value) + '\n')); } catch { /* the reader has gone */ } };
      // Phones and proxies close a line that stays silent for long.
      const alive = setInterval(() => send({ wait: true }), 15_000), steps: string[] = [];
      const step = (s: string) => { if (/^Read \d+ of/.test(s) && /^Read \d+ of/.test(steps[steps.length - 1] || '')) steps.pop(); steps.push(s); send({ step: s }); };
      try {
        const { files, refs } = sent.length ? await direct(sent) : await kept(a, ids);
        const { read, answer } = await readDocs({ a, files, refs, question, stop: stop.signal, step });
        const { lines, layout, ...doc } = read, scope = await buildScope(a);
        const body = { chat: true as const, answer: answer || docAnswer(doc), checkedAt: new Date().toISOString(), records: [], links: [], steps, doc: { ...doc, checks: doc.checks.slice(0, 200) } };
        let saved: unknown;
        if (keep && !stop.signal.aborted) {
          const asked = question || `Read ${refs.map(f => f.name).join(', ')}`.slice(0, 1900);
          saved = await saveTurn(a, chatId, asked, { ...body, doc: brief(body.doc), basis: answerBasis(a, scope, sent.length ? [] : ['documents']) }).catch(() => null) || false;
        }
        send({ answer: { ...body, read: { ...read, lines, layout }, ...(keep ? { saved } : {}) } });
      } catch (e) {
        send({ error: e instanceof MylaServiceError ? e.body : { error: e instanceof DocError ? e.message : 'Myla could not read this document. Please try again.' } });
        if (!(e instanceof DocError || e instanceof MylaServiceError)) console.error('myla_read_error', { name: e instanceof Error ? e.name : 'unknown' });
      } finally { clearInterval(alive); try { out.close(); } catch { /* already closed */ } }
    },
    cancel() { stop.abort(); },
  }), { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } });
}
/** A saved chat turn is small, so long lists are cut there. */
const brief = (d: Omit<DocRead, 'lines' | 'layout'>) => ({ ...d, checks: d.checks.slice(0, 12).map(c => ({ title: c.title, detail: c.detail.slice(0, 240) })), sections: d.sections.slice(0, 40).map(s => ({ ...s, name: s.name.slice(0, 80) })) });

async function direct(sent: File[]): Promise<{ files: DocFile[]; refs: DocFileRef[] }> {
  const problem = sent.map(f => docFileProblem(f.name, f.size, f.type)).find(Boolean); if (problem) throw new DocError(problem);
  return { files: await Promise.all(sent.map(async f => ({ name: f.name, mime: f.type, bytes: new Uint8Array(await f.arrayBuffer()) }))), refs: sent.map(f => ({ name: f.name })) };
}
async function kept(a: AuthCtx, ids: string[]): Promise<{ files: DocFile[]; refs: DocFileRef[] }> {
  const sb = await supabase(), files: DocFile[] = [], refs: DocFileRef[] = [];
  let size = 0;
  for (const id of ids) {
    const { att } = await visibleAttachment(a, id); if (!att) throw new DocError('This file could not be found. It may have been deleted.');
    size += Number(att.size) || 0; if (size > MAX_DOC_BYTES) throw new DocError('These files are larger than 12 MB together. Send them a few at a time.');
    const { data } = await sb.storage.from(storageBucket()).download(att.stored_name);
    if (!data) throw new DocError(`${att.file_name} did not finish uploading. Please send it again.`);
    files.push({ name: att.file_name, mime: att.mime, bytes: new Uint8Array(await data.arrayBuffer()) }); refs.push({ id: att.id, name: att.file_name, recordId: att.record_id });
  }
  if (files.reduce((n, f) => n + f.bytes.length, 0) > MAX_DOC_BYTES) throw new DocError('These files are larger than 12 MB together. Send them a few at a time.');
  return { files, refs };
}
