/* Draws a client document as a PDF, and as the same pages for the screen. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NextResponse } from 'next/server';
import { PDFDocument, rgb, type PDFFont, type PDFImage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { AuthCtx } from '@/lib/auth';
import { readGuard, capabilityGuard } from '@/lib/guard';
import { normaliseCompanyProfile } from '@/lib/company';
import { normaliseLines } from '@/lib/financial';
import { isPerPerson, payslipModel } from '@/lib/payslip';
import { loadDocument, withSymbol, type DocumentModel } from '@/lib/document-model';
import { layoutDocument, PAGE, type Mark } from '@/lib/document-layout';

export type BuiltDocument = {
  bytes: Uint8Array; filename: string; row: any; party: any; partyName: string; documentNo: string;
  title: string; total: number; balance: number; currency: string; company: ReturnType<typeof normaliseCompanyProfile>;
};

// Inter with same-width figures. next.config.mjs ships these files with the server.
const FONTS = join(process.cwd(), 'src/app/fonts');
let files: Promise<[Buffer, Buffer]> | null = null;
const fontFiles = () => files ??= Promise.all([readFile(join(FONTS, 'document-regular.ttf')), readFile(join(FONTS, 'document-bold.ttf'))]).catch(e => { files = null; throw e; });

/** Characters the font lacks are swapped for a plain one where there is one, or left out. */
function cleaner(font: PDFFont) {
  const has = new Set(font.getCharacterSet());
  const swap: Record<string, string> = { '\u00A0': ' ', '\u202F': ' ', '\u2009': ' ', '\t': ' ', '\u2010': '-', '\u2011': '-', '\u2012': '-', '\u2212': '-', '\u2264': '<=', '\u2265': '>=' };
  const known = (s: string) => [...s].every(c => has.has(c.codePointAt(0)!));
  return (text: string) => [...String(text ?? '').normalize('NFC').replace(/\r/g, '')].map(c => {
    if (c === '\n') return c;
    if (swap[c] && !(c !== '\t' && c !== '\u00A0' && known(c))) return swap[c];
    if (known(c)) return c;
    const plain = c.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    return plain && known(plain) ? plain : '';
  }).join('');
}

async function draw(doc: DocumentModel) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [regular, bold] = await fontFiles();
  // Letter joining is off so that widths measured here match the text in the preview.
  const options = { subset: true, features: { liga: false, kern: false, calt: false } };
  const fonts = { regular: await pdf.embedFont(regular, options), bold: await pdf.embedFont(bold, options) };
  let logo: PDFImage | null = null;
  const image = /^data:image\/(png|jpeg);base64,(.+)$/.exec(doc.company.logoDataUrl);
  if (image) {
    try { const bytes = Buffer.from(image[2], 'base64'); logo = image[1] === 'png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes); }
    catch { logo = null; }
  }
  const pages = layoutDocument(doc, {
    width: (s, size, b) => (b ? fonts.bold : fonts.regular).widthOfTextAtSize(s, size),
    clean: cleaner(fonts.regular), logo: logo && { w: logo.width, h: logo.height },
  });
  return { pdf, fonts, logo, pages };
}

/** The pages of a document, for showing on the screen. */
export async function documentPages(doc: DocumentModel): Promise<Mark[][]> { return (await draw(doc)).pages; }

const colour = (hex: string) => rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);

/** Builds the PDF a person may see. Used by the download and by emailing it, so both are always the same document. */
export async function buildDocumentPdf(a: AuthCtx, resource: string, id: string, person?: number): Promise<{ error: NextResponse } | { error?: undefined; document: BuiltDocument }> {
  const g = readGuard(a.config, a.role, resource) || capabilityGuard(a.role, 'exports'); if (g) return { error: g };
  const loaded = await loadDocument(a, resource, id);
  if (loaded.problem) return { error: NextResponse.json({ error: loaded.problem.error, ...(loaded.problem.errors ? { errors: loaded.problem.errors } : {}) }, { status: loaded.problem.status }) };
  let doc = loaded.doc;

  if (person !== undefined) {
    const lines = resource === 'payRuns' ? normaliseLines(doc.row.items) : [];
    if (!isPerPerson(lines) || !lines[person]) return { error: NextResponse.json({ error: 'This payslip was not found.' }, { status: 404 }) };
    const symbol = doc.symbol;
    doc = payslipModel(doc, lines[person], person, v => withSymbol(symbol, v));
  }
  const { pdf, fonts, logo, pages } = await draw(doc);
  pdf.setTitle(`${doc.company.displayName} ${doc.shortTitle} ${doc.number}`);
  pdf.setAuthor(doc.company.displayName); pdf.setCreator(doc.company.displayName); pdf.setSubject(`${doc.shortTitle} ${doc.number}`);
  const A4 = [595.28, 841.89] as const, k = A4[0] / PAGE.w;
  for (const marks of pages) {
    const page = pdf.addPage([...A4]);
    for (const m of marks) {
      if (m.t === 'text') page.drawText(m.s, { x: m.x * k, y: A4[1] - m.y * k, size: m.size * k, font: m.bold ? fonts.bold : fonts.regular, color: colour(m.color) });
      else if (m.t === 'box') page.drawRectangle({ x: m.x * k, y: A4[1] - (m.y + m.h) * k, width: m.w * k, height: m.h * k, color: colour(m.color) });
      else if (logo) page.drawImage(logo, { x: m.x * k, y: A4[1] - (m.y + m.h) * k, width: m.w * k, height: m.h * k });
    }
  }
  const bytes = await pdf.save();
  const filename = `${doc.prefix}-${doc.shortTitle.replace(/[^a-zA-Z0-9]+/g, '-')}-${doc.number.replace(/[^a-zA-Z0-9-]/g, '_')}.pdf`;
  return { document: {
    bytes, filename, row: doc.row, party: doc.party, partyName: doc.partyName, documentNo: doc.number, title: doc.shortTitle,
    total: doc.total, balance: doc.balance, currency: doc.currency, company: doc.company,
  } };
}
