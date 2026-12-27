/* Runs the ten everyday jobs at computer and phone size against the private copy
 * started by start.sh, and says pass or fail for each. Exit code 1 if any fails.
 * Jobs 1 to 5 follow one new company. Jobs 6 to 10 use a second one, so both halves run at once.
 *   node scripts/ready/run.mjs [computer|phone] [--only 7,9]   (jobs 2 to 4 need the ones before them) */
import fs from 'node:fs';
import path from 'node:path';
import { JOBS } from './jobs.mjs';
import { BASE, LAB, PASSWORD, kit, open } from './lib.mjs';

const args = process.argv.slice(2), at = args.indexOf('--only');
const only = at >= 0 ? new Set(args[at + 1].split(',').map(Number)) : null;
const sizes = ['computer', 'phone'].filter(s => !args.some(a => a === 'computer' || a === 'phone') || args.includes(s));
const app = fs.readFileSync(path.join(LAB, 'app.env'), 'utf8');
if (!/SUPABASE_URL=http:\/\/127\.0\.0\.1/.test(app)) throw new Error('These checks only run against the private copy from start.sh.');

/** The same calls as job 1, without the screens. */
async function newCompany({ context }, k, s) {
  const send = async (url, data) => { const r = await context.request.post(BASE + url, { data, headers: { origin: BASE } }), body = await r.json().catch(() => ({})); if (!r.ok()) throw new Error(`${url}: ${r.status()} ${JSON.stringify(body).slice(0, 200)}`); return body; };
  await send('/api/auth/register', { name: 'Tendai Owner', email: s.email, password: PASSWORD, company: s.company });
  const made = await send('/api/onboarding', { name: s.company, legalName: s.company, country: 'ZW', baseCurrency: 'USD', companyType: 'GENERAL_CONTRACTOR', size: 'MICRO', qualifiers: [], addons: [], setup: 'essentials', loadDemo: false });
  k.org = made.slug || String(made.next).split('/')[1];
  const mail = await k.mail(s.email, /confirm/i);
  await send('/api/auth/verify-email', { token: new URL(mail.Text.match(/https?:\S*verify\S*/)[0]).searchParams.get('token') });
}

async function runHalf(size, second) {
  const session = await open(size), tag = `${size}-${second ? 'b' : 'a'}${Date.now().toString(36)}`, k = kit(size, session), out = [];
  const s = { tag, email: `owner-${tag}@myla.test`, client: `client-${tag}@myla.test`, company: `Ready ${tag}` };
  k.clientEmail = s.client;
  /** Switches on the sections a trial includes, once, as an owner would in Settings. */
  s.allSections = async () => {
    if (s.sectionsOn) return;
    await k.go('settings'); await k.press(size === 'phone' ? /^Sections/ : 'Sections'); await k.settle();
    const button = k.page.getByRole('button', { name: 'Enable included sections' });
    if (size === 'phone') {
      await button.scrollIntoViewIfNeeded(); await k.settle(300);
      const box = await button.boundingBox();
      if (await k.page.evaluate(() => document.documentElement.scrollWidth > screen.width || document.body.scrollWidth > screen.width || [...document.querySelectorAll('main button')].some(b => b.getBoundingClientRect().left < 0))) k.later('On a phone, Settings, Sections is wider than the screen, so its buttons run off the edge.');
      await k.page.touchscreen.tap(Math.min(box.x + box.width / 2, 400), box.y + box.height / 2);
    } else await button.click();
    await k.sees('Settings updated'); s.sectionsOn = true;
  };
  const jobs = JOBS.filter(j => j.n > 5 === second && (!only || only.has(j.n)));
  if (second && jobs.length) await newCompany(session, k, s);
  for (const job of jobs) {
    const from = Date.now(); let error = '';
    if (job.n > 1 && !k.org) error = 'Not tried: there is no company without job 1.';
    else try { await job.run(k, s); } catch (e) { error = String(e.message).split('\nCall log')[0].replace(/\u001b\[\d+m/g, '').trim(); await k.shot(`failed-${job.n}`).catch(() => {}); }
    out.push({ n: job.n, name: job.name, size, pass: !error, error, seconds: Math.round((Date.now() - from) / 1000) });
    console.log(`${error ? 'FAIL' : 'pass'}  ${size.padEnd(8)} ${String(job.n).padStart(2)}. ${job.name}${error ? `\n        ${error}` : ''}`);
  }
  await session.browser.close();
  return { out, notes: k.notes };
}

const runs = await Promise.all(sizes.flatMap(size => [runHalf(size, false), runHalf(size, true)])), results = runs.flatMap(r => r.out), later = [...new Set(runs.flatMap(r => r.notes))];
console.log(`\n${'Job'.padEnd(74)}${sizes.map(s => s.padEnd(10)).join('')}`);
for (const job of JOBS) { const mine = results.filter(r => r.n === job.n); if (mine.length) console.log(`${`${job.n}. ${job.name}`.padEnd(74)}${sizes.map(s => (mine.find(r => r.size === s)?.pass ? 'pass' : 'FAIL').padEnd(10)).join('')}`); }
if (later.length) console.log(`\nSmaller things, for later:\n${later.map(x => `- ${x}`).join('\n')}`);
fs.writeFileSync(path.join(LAB, 'results.json'), JSON.stringify({ results, later }, null, 2));
process.exitCode = results.every(r => r.pass) ? 0 : 1;
