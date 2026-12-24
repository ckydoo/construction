/* Opens the files a person gave Myla and cuts them into parts small enough to be
 * read line by line. A part is a few pages, one photo or a stretch of text.
 * An Excel BOQ with clear headings is read exactly, without the AI service. */
import { PDFDocument } from 'pdf-lib';
import { MAX_DOC_PAGES, docFileProblem } from './doc-read';
import { detectLayout, parseBoq, type BoqLayout, type BoqResult } from './boq';

export type DocFile = { name: string; mime: string; bytes: Uint8Array };
export type Content = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } } | { type: 'file'; file: { filename: string; file_data: string } };
/** `split` gives smaller parts when one answer cannot hold every line. */
export type DocPart = { where: string; content: Content; split?: () => Promise<DocPart[]> };
/** Safe to show to the person. */
export class DocError extends Error {}

const PAGES = 2, CHARS = 7000;
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const pdf = (name: string, bytes: Uint8Array): Content => ({ type: 'file', file: { filename: name.replace(/[^\w .()-]/g, '_').slice(-80), file_data: `data:application/pdf;base64,${b64(bytes)}` } });
const isPdf = (b: Uint8Array) => Buffer.from(b.subarray(0, 1024)).includes('%PDF-');
const image = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 ? 'jpeg' : b[0] === 0x89 && b[1] === 0x50 ? 'png' : b[0] === 0x47 && b[1] === 0x49 ? 'gif' : Buffer.from(b.subarray(8, 12)).toString() === 'WEBP' ? 'webp' : '';

async function pdfParts(f: DocFile): Promise<{ parts: DocPart[]; pages: number }> {
  let doc: PDFDocument;
  try { doc = await PDFDocument.load(f.bytes, { updateMetadata: false }); }
  catch (e) { throw new DocError(/encrypt/i.test(String(e)) ? `${f.name} is protected with a password. Save a copy without the password and try again.` : `${f.name} could not be opened. Check that it opens on your device, then try again.`); }
  const pages = doc.getPageCount();
  if (pages > MAX_DOC_PAGES) throw new DocError(`${f.name} has ${pages} pages. Myla reads up to ${MAX_DOC_PAGES} pages at a time, so split it and send the parts one by one.`);
  const cut = async (from: number, to: number): Promise<DocPart> => {
    let bytes = f.bytes;
    if (from > 0 || to < pages) { const out = await PDFDocument.create(); for (const p of await out.copyPages(doc, Array.from({ length: to - from }, (_, i) => from + i))) out.addPage(p); bytes = await out.save(); }
    return { where: `${f.name}, ${to - from === 1 ? `page ${from + 1}` : `pages ${from + 1} to ${to}`}`, content: pdf(f.name, bytes), ...(to - from > 1 ? { split: () => Promise.all(Array.from({ length: to - from }, (_, i) => cut(from + i, from + i + 1))) } : {}) };
  };
  const parts: DocPart[] = [];
  for (let i = 0; i < pages; i += PAGES) parts.push(await cut(i, Math.min(pages, i + PAGES)));
  return { parts, pages };
}
/** Whole rows stay together, and each part repeats the headings from the top of the text. */
function textParts(name: string, text: string, size = CHARS, unit = 'part'): DocPart[] {
  const rows = text.split('\n'), out: string[][] = [[]];
  let n = 0;
  for (const row of rows) { if (n + row.length > size && out[out.length - 1].length) { out.push([]); n = 0; } out[out.length - 1].push(row); n += row.length + 1; }
  const top = rows.slice(0, 12).join('\n').slice(0, 800);
  return out.map((r, i) => ({
    where: out.length > 1 ? `${name}, ${unit} ${i + 1} of ${out.length}` : name,
    content: { type: 'text' as const, text: `${i ? `[The document starts like this, for its headings only. Do not list these rows again:]\n${top}\n\n[This part:]\n` : ''}${r.join('\n')}` },
    ...(r.length > 1 && size > 1500 ? { split: async () => textParts(`${name}${out.length > 1 ? `, ${unit} ${i + 1}` : ''}`, r.join('\n'), size / 2, 'piece') } : {}),
  }));
}
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };
/** Word text in reading order. A table row becomes "cell | cell | cell". */
export function wordText(xml: string): string {
  let out = '', cell = 0;
  for (const m of xml.matchAll(/<w:tc[ >]|<\/w:tc>|<\/w:tr>|<\/w:p>|<w:tab\/>|<w:br[^>]*\/>|<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)) {
    const t = m[0];
    if (m[1] !== undefined) out += m[1].replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e) => e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e] ?? all);
    else if (t.startsWith('<w:tc')) cell++;
    else if (t === '</w:tc>') { cell--; out = out.trimEnd() + ' | '; }
    else if (t === '</w:tr>' || t === '</w:p>') out += cell > 0 ? ' ' : '\n';
    else out += ' ';
  }
  return out.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
async function wordFile(f: DocFile): Promise<string> {
  try {
    const { default: JSZip } = await import('jszip');
    const entry: any = (await JSZip.loadAsync(f.bytes)).file('word/document.xml');
    // A small file can unpack to gigabytes, so its size is checked before it is opened.
    if (!entry || entry._data?.uncompressedSize > 30_000_000) throw new Error('not readable');
    return wordText(await entry.async('string'));
  } catch { throw new DocError(`${f.name} could not be opened. Check that it opens in Word, or save it as a PDF, then try again.`); }
}

export type OpenedDocs = {
  parts: DocPart[];
  /** Excel files whose headings are clear, read exactly. */
  exact?: BoqResult & { layout: BoqLayout };
  /** Everything, for a question about the document. Long PDFs are cut short. */
  whole: Content[]; shortened: boolean;
};
export async function openDocs(files: DocFile[]): Promise<OpenedDocs> {
  const out: OpenedDocs = { parts: [], whole: [], shortened: false };
  let pages = 0;
  for (const f of files) {
    const problem = docFileProblem(f.name, f.bytes.length, f.mime); if (problem) throw new DocError(problem);
    const kind = image(f.bytes);
    if (isPdf(f.bytes)) {
      const r = await pdfParts(f); out.parts.push(...r.parts); pages += r.pages;
      if (pages > MAX_DOC_PAGES) throw new DocError(`These files have more than ${MAX_DOC_PAGES} pages together. Send them a few at a time.`);
      if (pages <= 24) out.whole.push(pdf(f.name, f.bytes)); else { out.whole.push(...r.parts.slice(0, Math.max(0, 12 - out.whole.length)).map(p => p.content)); out.shortened = true; }
    } else if (kind) {
      const content: Content = { type: 'image_url', image_url: { url: `data:image/${kind};base64,${b64(f.bytes)}` } };
      out.parts.push({ where: f.name, content }); out.whole.push(content);
    } else if (/\.xlsx$/i.test(f.name)) {
      let sheets;
      try { const { readBoqFile } = await import('./boq-excel'); sheets = await readBoqFile(new Uint8Array(f.bytes).buffer); }
      catch { throw new DocError(`${f.name} could not be opened. Check that it opens in Excel and has no password, then try again.`); }
      const rows = sheets.map(s => `Sheet "${s.name}"\n${s.rows.map(r => `${r.row}: ${r.cells.map(c => c ?? '').join(' | ').replace(/( \| )+$/, '')}`).join('\n')}`).join('\n\n');
      const layout = detectLayout(sheets), found = files.length === 1 && Object.keys(layout).length ? parseBoq(sheets, layout) : null;
      // Only the top is needed when the rows were read exactly: who it is for and what it is.
      if (found?.lines.length) { out.exact = { ...found, layout }; out.parts.push(textParts(f.name, rows)[0]); }
      else out.parts.push(...textParts(f.name, rows));
      out.whole.push({ type: 'text', text: rows.slice(0, 200_000) }); if (rows.length > 200_000) out.shortened = true;
    } else {
      const text = /\.docx$/i.test(f.name) ? await wordFile(f) : new TextDecoder().decode(f.bytes);
      if (!text.trim() || text.includes('\u0000')) throw new DocError(`Myla found no text in ${f.name}. If it holds pictures of pages, save it as a PDF and try again.`);
      out.parts.push(...textParts(f.name, text)); out.whole.push({ type: 'text', text: text.slice(0, 200_000) }); if (text.length > 200_000) out.shortened = true;
    }
  }
  if (out.parts.length > 40) throw new DocError('This is too much to read at once. Send it in smaller pieces.');
  return out;
}
