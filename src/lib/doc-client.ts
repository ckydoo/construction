/* The device side of giving Myla a file: makes photos a sensible size, keeps the
 * files in Documents and follows the reading as it happens. */
import { orgApi } from './client';
import { askMyla, type AskResult } from './myla-stream';
import { docFileProblem, MAX_DOC_BYTES, MAX_DOC_FILES, type DocRead } from './doc-read';

export type ReadResult = AskResult & { read: DocRead };
const DIRECT = 4 * 1024 * 1024;
const oops = (message: string) => Object.assign(new Error(message), { plain: true });

/** Photos are turned upright and reduced to what a page needs to stay legible. */
async function photo(f: File): Promise<File> {
  if (!f.type.startsWith('image/') && !/\.(heic|heif)$/i.test(f.name)) return f;
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(f, { imageOrientation: 'from-image' }); }
  catch { throw oops(/hei[cf]/i.test(f.name + f.type) ? `This device cannot open ${f.name}. Take the photo as JPEG, or send a screenshot of it.` : `${f.name} could not be opened as a picture.`); }
  const scale = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  if (scale === 1 && f.size < 1_500_000 && /^image\/(jpeg|png|webp)$/.test(f.type)) { bmp.close(); return f; }
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
  const blob = await new Promise<Blob | null>(done => c.toBlob(done, 'image/jpeg', 0.88));
  if (!blob) throw oops(`${f.name} could not be prepared. Try another photo.`);
  return new File([blob], `${f.name.replace(/\.[a-z0-9]+$/i, '')}.jpg`, { type: 'image/jpeg' });
}
/** Adds to what is already chosen, and says why a file was not taken. */
export function chooseDocs(now: File[], more: File[]): { files: File[]; problem: string } {
  let problem = '';
  const files = [...now];
  for (const f of more) {
    const why = files.length >= MAX_DOC_FILES ? `Send up to ${MAX_DOC_FILES} files at a time.` : f.type.startsWith('image/') && f.size ? '' : docFileProblem(f.name, f.size, f.type);
    if (why) problem ||= why; else if (!files.some(x => x.name === f.name && x.size === f.size && x.lastModified === f.lastModified)) files.push(f);
  }
  return { files, problem };
}
/** Keeps one file in Documents. Returns nothing when this role cannot, because the caller keeps it elsewhere too. */
export async function keepFile(org: string, file: File): Promise<string | null> {
  try {
    const r = await send(org, { action: 'start', files: [{ name: file.name, size: file.size, type: file.type }] }); if (!r.ok) return null;
    const [f] = r.body.files, put = await fetch(f.url, { method: 'PUT', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
    if (put.ok) return f.id;
    void send(org, { action: 'discard', ids: [f.id] });
  } catch { /* the quotation still has its own copy */ }
  return null;
}
const send = async (org: string, body: unknown) => {
  const r = await fetch(orgApi(org, 'ai/documents'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: r.ok, body: await r.json().catch(() => null) };
};
export async function fileUnderJob(org: string, ids: string[], projectId: string) {
  const r = await send(org, { action: 'file', ids, projectId }); if (!r.ok) throw oops(r.body?.error || 'The file could not be moved to this job.');
}
/** `kept` holds files from an earlier try, so reading again does not store them twice. */
export async function readFiles({ org, files, question = '', chat, stop, onStep, kept }: { org: string; files: File[]; question?: string; chat?: string | null; stop: AbortSignal; onStep: (s: string) => void; kept?: { ids?: string[] } }): Promise<ReadResult> {
  const url = orgApi(org, 'ai/read'), extra = { question, ...(chat !== undefined ? { chat } : {}) };
  if (kept?.ids) return askMyla<ReadResult>(url, { fileIds: kept.ids, ...extra }, 300_000, stop, onStep);
  onStep(files.length === 1 ? `Preparing ${files[0].name}` : `Preparing ${files.length} files`);
  const ready: File[] = []; for (const f of files) ready.push(await photo(f));
  const size = ready.reduce((n, f) => n + f.size, 0);
  if (size > MAX_DOC_BYTES) throw oops('These files are larger than 12 MB together. Send them a few at a time.');
  const start = await send(org, { action: 'start', files: ready.map(f => ({ name: f.name, size: f.size, type: f.type })) });
  if (!start.ok) {
    // This role cannot add to Documents, so the file is read now and kept with the quotation instead.
    if (start.body?.code !== 'CANNOT_KEEP') throw oops(start.body?.error || 'The file could not be uploaded. Please try again.');
    if (size > DIRECT) throw oops('Your role cannot add to Documents, so Myla can only read files up to 4 MB here. Ask an administrator to send this one.');
    const form = new FormData(); ready.forEach(f => form.append('file', f)); form.set('request', JSON.stringify(extra));
    return askMyla<ReadResult>(url, form, 300_000, stop, onStep);
  }
  const placed: { id: string; url: string }[] = start.body.files, ids = placed.map(f => f.id);
  onStep('Saving to Documents');
  try {
    await Promise.all(placed.map(async (f, i) => { const r = await fetch(f.url, { method: 'PUT', headers: { 'Content-Type': ready[i].type || 'application/octet-stream' }, body: ready[i], signal: stop }); if (!r.ok) throw new Error('upload'); }));
  } catch (e) {
    void send(org, { action: 'discard', ids });
    if (stop.aborted) throw e;
    throw oops('The file could not be uploaded. Check your connection and try again.');
  }
  if (kept) kept.ids = ids;
  return askMyla<ReadResult>(url, { fileIds: ids, ...extra }, 300_000, stop, onStep);
}

/* Moves what was read to the page that uses it, without a copy on the device.
 * It is gone after a refresh, like any form that was not saved. */
let waiting: { to: string; value: unknown; file?: File } | null = null;
export const handOver = (to: string, value: unknown, file?: File) => { waiting = { to, value, file }; };
export function takeOver<T>(to: string): { value: T; file?: File } | null {
  if (waiting?.to !== to) return null;
  const got = waiting as { value: T; file?: File };
  // React may build a page twice while developing, so it is cleared a moment later.
  setTimeout(() => { if (waiting === got as any) waiting = null; }, 1000);
  return got;
}
