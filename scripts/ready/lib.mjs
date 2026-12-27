/* Shared by the ten ready checks: one browser at computer or phone size, plus small helpers.
 * A step either works or throws. "check" compares a figure and says both sides when they differ. */
import fs from 'node:fs';
import path from 'node:path';
import { chromium, devices } from 'playwright';

export const BASE = 'http://localhost:3000', MAIL = 'http://127.0.0.1:8025';
export const LAB = process.env.READY_LAB || '/tmp/myla-ready';
export const PASSWORD = 'Ready-check-pass-1';
export const day = (add = 0) => new Date(Date.now() + 2 * 3600e3 + add * 86400e3).toISOString().slice(0, 10);
export const usd = n => `US$${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;
const matches = (text, words) => words instanceof RegExp ? words.test(text) : text.includes(words);

export async function open(size, state) {
  const browser = await chromium.launch(process.env.READY_CHROMIUM ? { executablePath: process.env.READY_CHROMIUM } : {});
  const look = size === 'phone' ? { ...devices['Pixel 7'] } : { viewport: { width: 1366, height: 768 } };
  const saved = state && fs.existsSync(state) ? { storageState: state } : {};
  const context = await browser.newContext({ ...look, ...saved, baseURL: BASE, timezoneId: 'Africa/Harare', acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  return { browser, context, page };
}

export function kit(size, session, org) {
  const { page, context } = session, shots = path.join(LAB, 'shots');
  fs.mkdirSync(shots, { recursive: true });
  const k = {
    size, phone: size === 'phone', page, context, org, notes: [],
    /** A figure that must be right. */
    check(what, got, want) {
      const same = typeof want === 'number' ? got !== null && got !== undefined && got !== '' && near(got, want) : got === want;
      if (!same) throw new Error(`${what}: Myla has ${JSON.stringify(got)}, it should be ${JSON.stringify(want)}`);
    },
    ok(what, yes) { if (!yes) throw new Error(what); },
    /** Smaller than a failure: goes on the list for later. */
    later(text) { if (!k.notes.includes(text)) k.notes.push(text); },
    async settle(ms = 400) { await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}); await page.waitForTimeout(ms); },
    async go(to) { await page.goto(`/${k.org}/${to}`); await k.settle(); },
    async text(where = 'body') { return (await page.locator(where).last().innerText()).replace(/\s+/g, ' '); },
    /** Waits until the page shows these words. */
    async sees(words, where = 'body') {
      for (const w of [words].flat()) {
        const end = Date.now() + 10000;
        let t = '';
        do { t = await k.text(where).catch(() => ''); if (matches(t, w)) break; await page.waitForTimeout(250); } while (Date.now() < end);
        if (!matches(t, w)) throw new Error(`The screen does not show "${w}"`);
      }
    },
    /** Anything a person would press: a button, a link that looks like one, or a menu line. */
    button(name, where = page) {
      const how = { name, exact: typeof name === 'string' };
      return where.getByRole('button', how).or(where.getByRole('link', how)).or(where.getByRole('menuitem', how)).locator('visible=true');
    },
    async press(name, where) { await k.button(name, where).first().click(); },
    async shot(name) { await page.screenshot({ path: path.join(shots, `${size}-${name}.png`) }); },
    /** The same calls the screens make, used to set the scene and to read back what was saved. */
    async api(method, url, body, who = context) {
      const r = await who.request.fetch(`${BASE}/api/${k.org}/${url}`, { method, ...(body ? { data: body } : {}), headers: { origin: BASE } });
      const data = await r.json().catch(() => ({}));
      return { status: r.status(), ...data };
    },
    async make(resource, body) {
      const r = await k.api('POST', `records/${resource}`, body);
      if (!r.row) throw new Error(`Could not set up ${resource}: ${JSON.stringify(r).slice(0, 300)}`);
      return r.row;
    },
    async get(resource, id) { const r = await k.api('GET', `records/${resource}/${id}`); return r.row || r; },
    async list(resource, query = '') { return (await k.api('GET', `records/${resource}?pageSize=100${query}`)).rows || []; },
    /** A won job, made from an accepted quotation, for the checks that start with one. */
    async wonJob({ name, lines = [['Materials', 6000], ['Labour', 4000]], deposit = 0, retention = 0, endDate, markup = 0 }) {
      const client = await k.make('clients', { name: `${name} client`, email: k.clientEmail || `client-${size}@myla.test`, phone: '0772000000' });
      const items = lines.map(([description, unitPrice]) => ({ description, qty: 1, unit: 'sum', unitPrice, total: unitPrice }));
      const total = lines.reduce((t, l) => t + l[1], 0) * (1 + markup / 100);
      const quote = await k.make('estimates', { name, clientId: client.id, submittedDate: day(), validUntil: day(30), submissionReviewed: true, scope: 'All work listed. Council fees not included.', currency: 'USD', markup, items, total, status: 'DRAFT' });
      const won = await k.api('POST', `records/estimates/${quote.id}/convert`, { to: 'quote-to-job', acceptance: { confirmed: true, method: 'WRITTEN', acceptedBy: 'Client' }, deal: { depositPct: deposit, retentionPct: retention, startDate: day() } });
      if (!won.primary || !won.sourceUpdated) throw new Error(`Could not set up the job: ${JSON.stringify(won).slice(0, 300)}`);
      if (endDate) await k.api('PATCH', `records/projects/${won.primary.id}`, { endDate });
      return { client, quote, job: won.primary, rows: won.rows };
    },
    async finance(jobId) { return (await k.api('GET', `projects/${jobId}`)).finance; },
    async mail(to, subject, after = 0) {
      for (let i = 0; i < 40; i++) {
        const all = await (await fetch(`${MAIL}/api/v1/messages?limit=200`)).json();
        const m = all.messages.find(x => x.To.some(t => t.Address === to) && subject.test(x.Subject) && Date.parse(x.Created) >= after);
        if (m) return (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json();
        await page.waitForTimeout(250);
      }
      throw new Error(`No email to ${to} matching ${subject}`);
    },
  };
  return k;
}
