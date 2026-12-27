/* Places a client document on A4 pages. The result is a list of marks per page
 * that the PDF and the on-screen preview both draw, so the preview is the PDF.
 * Measured in screen pixels at 96 per inch, from the top left. */
import { amount, quantity, rate, type DocumentFact, type DocumentModel } from './document-model';

export const PAGE = { w: 794, h: 1123 };
const X = 56, RIGHT = PAGE.w - X, W = RIGHT - X, TOP = 52, END = PAGE.h - 66;
export const NAVY = '#03203F', TEXT = '#29465F', MUTED = '#51697B', RULE = '#E1E8EF', ORANGE = '#F58712', SIGN = '#9FB0C0';

export type Mark =
  | { t: 'text'; x: number; y: number; s: string; size: number; bold: boolean; color: string; /** The right edge, for text that ends at a column. */ end?: number }
  | { t: 'box'; x: number; y: number; w: number; h: number; color: string }
  | { t: 'logo'; x: number; y: number; w: number; h: number };
export type Measure = {
  width: (s: string, size: number, bold: boolean) => number;
  /** Leaves out characters the document font cannot draw. */
  clean: (s: string) => string;
  logo: { w: number; h: number } | null;
};

export function layoutDocument(doc: DocumentModel, measure: Measure): Mark[][] {
  const pages: Mark[][] = [[]];
  let y = TOP, header: (() => void) | null = null;
  const put = (m: Mark) => { pages[pages.length - 1].push(m); };
  const w = (s: string, size: number, bold = false) => measure.width(measure.clean(s), size, bold);
  const text = (s: string, x: number, at: number, size: number, o: { bold?: boolean; color?: string; right?: boolean } = {}) => {
    const c = measure.clean(s); if (!c.trim()) return;
    put({ t: 'text', x: o.right ? x - measure.width(c, size, !!o.bold) : x, y: at, s: c, size, bold: !!o.bold, color: o.color || NAVY, ...(o.right ? { end: x } : {}) });
  };
  const rule = (at: number, x = X, width = W, color = RULE, h = 1) => put({ t: 'box', x, y: at, w: width, h, color });
  const wrap = (s: string, max: number, size: number, bold = false): string[] => {
    const out: string[] = [];
    for (const para of measure.clean(s).split('\n')) {
      let line = '';
      for (let word of para.trim().split(/\s+/).filter(Boolean)) {
        // A single word wider than the column, such as a long web address, is broken rather than run over.
        while (measure.width(word, size, bold) > max) {
          if (line) { out.push(line); line = ''; }
          let n = word.length - 1;
          while (n > 1 && measure.width(word.slice(0, n), size, bold) > max) n--;
          out.push(word.slice(0, n)); word = word.slice(n);
        }
        const next = line ? `${line} ${word}` : word;
        if (line && measure.width(next, size, bold) > max) { out.push(line); line = word; } else line = next;
      }
      if (line) out.push(line);
    }
    return out;
  };
  const fit = (s: string, max: number, size: number, min: number, bold = false) => { while (size > min && w(s, size, bold) > max) size -= 0.5; return size; };
  const room = (h: number) => { if (y + h <= END) return; pages.push([]); y = TOP; header?.(); };

  // The company, and what this document is.
  const kindSize = fit(doc.kind, 300, 24, 16, true), kindW = Math.max(w(doc.kind, kindSize, true), 120);
  let nameX = X + 66, logoH = 52;
  if (measure.logo) {
    const k = Math.min(150 / measure.logo.w, 64 / measure.logo.h);
    const lw = measure.logo.w * k; logoH = measure.logo.h * k;
    put({ t: 'logo', x: X, y, w: lw, h: logoH }); nameX = X + lw + 16;
  } else {
    put({ t: 'box', x: X, y, w: 52, h: 52, color: NAVY });
    text(doc.initials, X + 26 + w(doc.initials, 18, true) / 2, y + 32, 18, { bold: true, color: '#FFFFFF', right: true });
  }
  const nameW = RIGHT - kindW - 24 - nameX;
  let left = y + 15;
  for (const l of wrap(doc.company.displayName, nameW, 16, true)) { text(l, nameX, left, 16, { bold: true }); left += 20; }
  for (const line of doc.companyLines) for (const l of wrap(line, nameW, 12)) { text(l, nameX, left, 12, { color: MUTED }); left += 17; }
  text(doc.kind, RIGHT, y + 21, kindSize, { bold: true, right: true });
  text([doc.number, doc.mark].filter(Boolean).join(' · '), RIGHT, y + 43, 13, { color: MUTED, right: true });
  y = Math.max(y + logoH, left - 12) + 28;

  put({ t: 'box', x: X, y, w: 52, h: 3, color: ORANGE }); y += 17;
  for (const l of wrap(doc.heading, W, 26, true)) { text(l, X, y + 24, 26, { bold: true }); y += 32; }
  y += 6;
  for (const l of wrap(doc.intro, W, 14)) { text(l, X, y + 14, 14, { color: MUTED }); y += 20; }
  y += 18;

  // Who it is for, the dates and the amount.
  rule(y); y += 16;
  const factRow = (facts: DocumentFact[], share: number[]) => {
    const gap = 20, unit = (W - gap * (facts.length - 1)) / share.reduce((a, b) => a + b, 0);
    let x = X, deep = 0;
    facts.forEach((f, i) => {
      const col = unit * share[i]; let at = y + 11;
      text(f.label, x, at, 12, { color: MUTED }); at += 22;
      const money = f.strong && i === facts.length - 1 && i > 0, size = money ? fit(f.value, col, 18, 11, true) : 14;
      for (const l of money ? [f.value] : wrap(f.value, col, size, f.strong)) { text(l, x, at, size, { bold: f.strong }); at += 20; }
      for (const n of (f.note || '').split('\n')) for (const l of wrap(n, col, 12)) { text(l, x, at - 1, 12, { color: MUTED }); at += 17; }
      deep = Math.max(deep, at - y); x += col + gap;
    });
    y += deep;
  };
  factRow(doc.facts, doc.facts.map((_, i) => (i === 0 ? 1.55 : i === doc.facts.length - 1 ? 1.25 : 1)));
  rule(y); y += 26;

  // The work. Columns widen for large figures, and a column with nothing in it is left out.
  const priced = doc.view === 'LINES', sums = doc.view !== 'TOTAL';
  const lines = doc.rows.flatMap(r => (r.kind === 'line' ? [r.line] : []));
  const headings = doc.rows.flatMap(r => (r.kind === 'heading' && r.amount !== null ? [r.amount] : []));
  const widest = (least: number, head: string, values: string[], bold = false) => Math.max(least, w(head, 12) + 14, ...values.map(v => w(v, bold ? 14 : 13, bold) + 14));
  const amountHead = `${doc.pay ? 'Gross pay' : 'Amount'}, ${doc.symbol}`;
  const amountW = sums ? Math.max(widest(112, amountHead, priced ? lines.map(l => amount(l.total)) : []), widest(0, '', headings.map(amount), true)) : 0;
  const rateW = priced && !doc.pay ? widest(90, 'Rate', lines.map(l => rate(l.unitPrice))) : 0;
  const unitText = (u?: string) => String(u || '').slice(0, 14);
  const unitW = doc.pay ? 0 : Math.min(110, widest(58, 'Unit', lines.map(l => unitText(l.unit))));
  const rateX = RIGHT - amountW, unitX = rateX - rateW - unitW + 14, qtyX = unitX - 14, qtyW = doc.pay ? 0 : widest(50, 'Qty', lines.map(l => quantity(l.qty)));
  const workW = qtyX - qtyW - X;
  const tableHead = () => {
    text(doc.pay || 'Work', X, y + 11, 12, { color: MUTED });
    if (!doc.pay) { text('Qty', qtyX, y + 11, 12, { color: MUTED, right: true }); text('Unit', unitX, y + 11, 12, { color: MUTED }); }
    if (priced && !doc.pay) text('Rate', rateX, y + 11, 12, { color: MUTED, right: true });
    if (sums) text(amountHead, RIGHT, y + 11, 12, { color: MUTED, right: true });
    y += 24; rule(y, X, W, NAVY, 1.5); y += 2;
  };
  room(110); tableHead(); header = tableHead;
  let first = true;
  for (const [i, r] of doc.rows.entries()) {
    if (r.kind === 'heading') {
      const name = wrap(r.text, sums ? W - amountW - 10 : W, 14, true);
      room(20 + name.length * 18 + (doc.rows[i + 2]?.kind === 'line' ? 56 : 28)); // a heading stays with its first two lines
      y += 15; name.forEach((l, n) => text(l, X, y + 14 + n * 18, 14, { bold: true }));
      if (r.amount !== null) text(amount(r.amount), RIGHT, y + 14, 14, { bold: true, right: true });
      y += name.length * 18 + 5; first = false; continue;
    }
    const l = r.line, name = wrap(l.description, workW, 13), detail = l.detail ? wrap(l.detail, workW, 12) : [];
    // Very long wording runs on to the next page a line at a time.
    room(Math.min(10 + (name.length + detail.length) * 18, 200));
    if (!first) rule(y); first = false;
    const at = y + 18;
    if (!doc.pay) { text(quantity(l.qty), qtyX, at, 13, { color: TEXT, right: true }); text(unitText(l.unit), unitX, at, 13, { color: TEXT }); }
    if (r.priced) { if (!doc.pay) text(rate(l.unitPrice), rateX, at, 13, { color: TEXT, right: true }); text(amount(l.total), RIGHT, at, 13, { color: TEXT, right: true }); }
    y += 5;
    for (const s of name) { room(18); text(s, X, y + 13, 13, { color: TEXT }); y += 18; }
    for (const s of detail) { room(18); text(s, X, y + 12, 12, { color: MUTED }); y += 18; }
    y += 5;
  }
  header = null;

  // The totals stay together.
  const size = (k: string) => (k === 'total' ? 19 : 14);
  const boxW = Math.min(W, Math.max(320, ...doc.totals.map(t => w(t.label, size(t.kind), t.kind === 'total') + w(t.value, size(t.kind), t.kind === 'total') + 30)));
  const high = (k: string) => (k === 'total' ? 46 : 24);
  room(22 + doc.totals.reduce((a, t) => a + high(t.kind), 0) + (doc.reporting ? 20 : 0)); y += 20;
  if (doc.totals[0].kind === 'line') rule(y, RIGHT - boxW, boxW, NAVY, 1.5);
  if (doc.totals[0].kind === 'line') y += 8;
  for (const t of doc.totals) {
    const total = t.kind === 'total', color = total ? NAVY : MUTED, at = y + (total ? 29 : 16);
    if (total) rule(y, RIGHT - boxW, boxW, NAVY, 1.5);
    text(t.label, RIGHT - boxW, at, size(t.kind), { bold: total, color }); text(t.value, RIGHT, at, size(t.kind), { bold: total, color, right: true });
    y += high(t.kind);
  }
  if (doc.reporting) { text(doc.reporting, RIGHT, y + 14, 12, { color: MUTED, right: true }); y += 20; }

  // Terms and any other details, as short labelled rows.
  const table = (title: string, rows: { label: string; text: string }[]) => {
    if (!rows.length) return;
    room(84); y += 30; text(title, X, y + 14, 16, { bold: true }); y += 26;
    for (const r of rows) {
      const label = wrap(r.label, 126, 13, true), body = wrap(r.text, W - 140, 13);
      room(18 + Math.min(Math.max(label.length, body.length), 3) * 19); rule(y); y += 9;
      label.forEach((s, i) => text(s, X, y + 13 + i * 19, 13, { bold: true }));
      const from = y, page = pages.length;
      for (const s of body) { room(19); text(s, X + 140, y + 13, 13, { color: TEXT }); y += 19; }
      if (pages.length === page) y = Math.max(y, from + label.length * 19);
      y += 9;
    }
  };
  table('Details', doc.more.map(f => ({ label: f.label, text: f.value })));
  table('Terms', doc.terms);

  const half = (W - 48) / 2;
  room(134); y += 38;
  doc.signatures.forEach((s, i) => {
    const x = X + i * (half + 48);
    text(wrap(s.title, half, 13, true)[0] || '', x, y + 13, 13, { bold: true });
    rule(y + 68, x, half, SIGN); text(wrap(s.name, half, 13)[0] || '', x, y + 88, 13, { color: MUTED });
  });
  y += 94;
  const thanks = wrap(doc.footerNote, W, 13);
  if (thanks.length) { room(24 + thanks.length * 19); y += 24; for (const s of thanks) { text(s, X, y + 13, 13, { color: MUTED }); y += 19; } }

  pages.forEach((page, i) => {
    const of = `Page ${i + 1} of ${pages.length}`, at = PAGE.h - 32;
    const add = (s: string, x: number, end?: number) => page.push({ t: 'text', x, y: at, s, size: 11, bold: false, color: MUTED, ...(end ? { end } : {}) });
    add(wrap(`${doc.company.displayName} · ${doc.shortTitle} ${doc.number}`, W - 120, 11)[0] || '', X);
    add(of, RIGHT - measure.width(of, 11, false), RIGHT);
  });
  return pages;
}
