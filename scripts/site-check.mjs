/* Checks the live site from outside: pages load, the database answers, and the
 * daily billing and notification jobs ran. Reads public pages only.
 *   node scripts/site-check.mjs */
const APP = process.env.SITE_CHECK_APP_URL || 'https://app.myla.co.zw';
const SITE = process.env.SITE_CHECK_SITE_URL || 'https://myla.co.zw';
// Each job runs daily, at any minute within its hour, so allow a little over a day.
const MAX_JOB_AGE_HOURS = 27;
const TRIES = 3;
const RETRY_MS = Number(process.env.SITE_CHECK_RETRY_MS ?? 20_000);

async function get(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'cache-control': 'no-cache' } });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response;
}

async function check() {
  await get(`${SITE}/`);
  await get(`${APP}/login`);
  const health = await (await get(`${APP}/api/health`)).json();
  if (!health.ok || health.db !== 'up') throw new Error('The health page says the database is not reachable');
  for (const job of ['billing', 'notifications']) {
    const last = Date.parse(health.heartbeats?.[job] ?? '');
    if (Number.isNaN(last)) throw new Error(`The daily ${job} job has never reported`);
    const hours = (Date.now() - last) / 3_600_000;
    if (hours > MAX_JOB_AGE_HOURS) throw new Error(`The daily ${job} job last ran ${Math.round(hours)} hours ago`);
  }
}

for (let attempt = 1; ; attempt += 1) {
  try {
    await check();
    console.log('OK: site, sign-in page, database and daily jobs are working.');
    break;
  } catch (error) {
    console.error(`Attempt ${attempt} of ${TRIES}: ${error.message}`);
    if (attempt === TRIES) process.exit(1);
    await new Promise(resolve => setTimeout(resolve, RETRY_MS));
  }
}
