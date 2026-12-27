/* The ten everyday jobs a small builder must be able to finish in Myla, agreed with
 * Ckydoo on 27 December 2026. A job fails only if it cannot be finished or shows a wrong
 * amount. Anything smaller goes in k.later() and is printed as a list for later.
 * Do not add jobs here to test a new idea: the list is the finish line. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, LAB, PASSWORD, day, open, usd } from './lib.mjs';

const PDF = m => m.Attachments.find(a => /pdf/.test(a.ContentType));
async function pdfText(bytes, name) {
  const file = path.join(LAB, `${name}.pdf`);
  fs.writeFileSync(file, bytes);
  return execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' });
}
async function attached(k, mail, name) {
  const part = PDF(mail);
  k.ok('The email has no PDF attached', !!part);
  const r = await fetch(`http://127.0.0.1:8025/api/v1/message/${mail.ID}/part/${part.PartID}`);
  return pdfText(Buffer.from(await r.arrayBuffer()), `${k.size}-${name}`);
}
const field = (k, key) => k.page.locator(`[data-field-key=${key}]`).locator('visible=true').first();
const type = (k, key, value) => field(k, key).locator('input,textarea').first().fill(String(value));
async function pick(k, key, name) {
  await field(k, key).locator('input,button').first().click();
  await k.page.keyboard.type(name);
  await k.page.getByRole('option', { name: new RegExp(`^${name}`) }).first().click();
}
async function saveForm(k) { await k.page.getByRole('button', { name: /^(Create|Save|Record)/ }).locator('visible=true').last().click(); await k.settle(700); }
/** Presses a step that asks "are you sure" and says yes. */
async function pressAndConfirm(k, name) { await k.press(name); await k.settle(300); await k.button(name).last().click(); await k.settle(700); }
async function sendEmail(k) {
  const tick = k.page.getByText('I have checked the details and the amount');
  // The draft tick box only appears once the email has loaded, so wait for its subject line first.
  await k.button('Send email').waitFor();
  await k.page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(x => x.value.startsWith('Dear')));
  if (await tick.count()) await tick.click();
  await k.press('Send email');
  await k.sees(/(Quotation|Variation|Invoice) emailed/);
}
/** Records money from a client on one invoice, typing only the amount, date and method. */
async function receive(k, invoiceId, amount) {
  await k.go(`m/arInvoices?open=${invoiceId}`);
  await k.press('Record payment');
  const box = key => k.page.locator(`[data-receipt-field=${key}]`);
  await box('amount').locator('input').waitFor();
  const offered = Number(await box('amount').locator('input').inputValue());
  if (amount !== offered) await box('amount').locator('input').fill(String(amount));
  if (!(await box('paymentDate').locator('input').inputValue())) { k.later('Recording a payment starts with a blank date instead of today.'); await box('paymentDate').locator('input').fill(day()); }
  await box('method').locator('select').selectOption('Cash');
  await k.button('Record payment').last().click();
  await k.sees('Receipt recorded');
  await k.settle();
  return offered;
}
const claimSums = k => k.text('[data-testid=claim-sums]');
async function claim(k, jobId, pct) {
  await k.go(`projects/${jobId}`);
  if (await k.button('New claim').count()) await k.press('New claim'); else { await k.press('More job actions'); await k.press('New claim'); }
  await k.page.waitForURL(/\/claim/);
  const done = k.page.getByLabel(/done to date in percent/).first();
  await done.fill(String(pct));
  await k.settle(300);
  const sums = await claimSums(k);
  await k.press('Create invoice');
  await k.sees('Create this invoice for');
  await k.button('Create invoice').last().click();
  await k.sees(/Invoice INV-\d+ created/);
  return sums;
}

export const JOBS = [
  { n: 1, name: 'Start: sign up, set up the company, confirm the email', async run(k, s) {
    const p = k.page;
    await p.goto('/login'); await k.settle();
    await p.getByRole('button', { name: /create|register|sign up/i }).first().click();
    await p.getByLabel('Your full name').fill('Tendai Owner');
    await p.getByLabel('Company name').fill(s.company);
    await p.getByLabel('Work email').fill(s.email);
    await p.locator('input[type=password]').first().fill(PASSWORD);
    await p.getByRole('button', { name: /Create account & cont/ }).click();
    await p.waitForURL(/onboarding/); await k.settle();
    await k.press('Continue');
    await k.press(/^Building contractor/); await k.press('Continue');
    await p.locator('main .grid button').first().click(); await k.press('Continue');
    await k.press('Continue');
    await k.press('Open my company');
    await p.waitForURL(/dashboard/, { timeout: 25000 }); await k.settle();
    k.org = p.url().split('/')[3];
    await k.sees(['Add your first client', 'Free trial active']);
    await k.shot('01-home');
    const mail = await k.mail(s.email, /confirm/i);
    await p.goto(mail.Text.match(/https?:\S*verify\S*/)[0]); await k.settle();
    await k.press('Confirm email address');
    await k.sees('Your email is verified');
    await k.go('dashboard');
    k.ok('Home still asks to verify the email after it was confirmed', !(await k.text()).includes('Verify your email'));
  } },

  { n: 2, name: 'Quotation: add a client, price the work, email it', async run(k, s) {
    const p = k.page;
    await k.go('dashboard'); await k.press('Add client');
    await p.getByRole('textbox', { name: /Client name/ }).fill('Mrs Moyo');
    await p.getByRole('textbox', { name: /Phone/ }).fill('0772 000 000');
    await p.getByRole('textbox', { name: /Email/ }).fill(s.client);
    await k.press('Create client'); await k.sees('Client created');
    await k.go('dashboard'); await k.press('Create quote'); await p.waitForURL(/quotes\/new/); await k.settle();
    await p.getByPlaceholder('Search or add a client').click(); await p.keyboard.type('Mrs Moyo');
    await p.getByRole('option', { name: 'Mrs Moyo' }).first().click();
    await p.getByPlaceholder('Moyo house, Greendale').fill('Boundary wall');
    await p.getByLabel('Work, line 1').fill('Bricks and cement');
    await p.getByLabel(/^Quantity/).first().fill('3');
    await p.getByLabel(/^Unit cost/).first().fill('1250.50');
    await k.press('Add a line');
    await p.getByLabel('Work, line 2').fill('Labour');
    await p.getByLabel(/^Unit cost/).nth(1).fill('1200');
    k.ok('A new quotation adds a markup nobody typed', !Number(await p.getByLabel('Markup').inputValue()));
    await p.getByLabel('Markup').fill('10'); await k.settle();
    await k.sees(['Quotation total US$5,446.65', 'Cost US$4,951.50', 'Profit US$495.15']);
    await k.shot('02-quotation');
    await k.press('Send to client'); await sendEmail(k);
    const q = (await k.list('estimates')).find(x => x.name === 'Boundary wall');
    k.check('Quotation total', q.total, 5446.65);
    k.check('Quotation status', q.status, 'SUBMITTED');
    s.quoteId = q.id;
    const mail = await k.mail(s.client, /quotation/i);
    k.ok('The email does not give the total', mail.Text.includes('US$5,446.65'));
    const pdf = await attached(k, mail, 'quotation');
    k.ok('The PDF does not give the total, 5,446.65', pdf.includes('5,446.65'));
    k.ok('The client’s PDF shows the builder’s cost', !pdf.includes('4,951.50') && !pdf.includes('495.15'));
  } },

  { n: 3, name: 'Win the job: accepted, job started, deposit invoice sent', async run(k, s) {
    const p = k.page;
    await k.go(`quotes/${s.quoteId}`); await k.press('Client accepted');
    await p.getByLabel(/Accepted by/).fill('Mrs Moyo');
    await p.getByLabel(/^Deposit \(%\)/).fill('30');
    await p.getByText(/I confirm the client accepted/).click();
    await k.press('Start the job');
    await p.waitForURL(/projects\//, { timeout: 20000 }); await k.settle();
    s.jobId = p.url().split('/projects/')[1].split(/[?#]/)[0];
    await k.sees(['Contract value US$5,446.65', 'Send the deposit invoice, US$1,634']);
    await k.shot('03-job');
    await k.press('Send deposit invoice'); await k.settle();
    await k.press('Email to client'); await sendEmail(k);
    const inv = (await k.list('arInvoices')).find(i => i.projectId === s.jobId);
    s.depositId = inv.id;
    k.check('Deposit invoice', inv.total, 1634);
    k.check('Deposit invoice status', inv.status, 'ISSUED');
    const mail = await k.mail(s.client, /invoice/i);
    k.ok('The invoice PDF does not give the amount', (await attached(k, mail, 'deposit')).includes('1,634'));
  } },

  { n: 4, name: 'Get paid: part payment, then the rest', async run(k, s) {
    await receive(k, s.depositId, 1000);
    let inv = await k.get('arInvoices', s.depositId);
    k.check('Paid after the part payment', inv.amountPaid, 1000);
    k.check('Status after the part payment', inv.status, 'PARTIALLY_PAID');
    await k.go('m/arInvoices'); await k.sees('US$634'); await k.shot('04-part-paid');
    await k.go(`projects/${s.jobId}`); await k.sees('Outstanding US$634');
    const offered = await receive(k, s.depositId, 634);
    k.check('Amount offered for the rest', offered, 634);
    inv = await k.get('arInvoices', s.depositId);
    k.check('Paid in the end', inv.amountPaid, 1634);
    k.check('Status in the end', inv.status, 'PAID');
    await k.go(`projects/${s.jobId}`); await k.sees('Outstanding US$0');
    await k.go('dashboard'); await k.sees('US$1,634');
    const paid = (await k.list('payments')).filter(x => x.direction === 'RECEIPT').reduce((t, x) => t + Number(x.amount), 0);
    k.check('Money received in total', paid, 1634);
  } },

  { n: 5, name: 'Progress claim: claim, hold retention, release it', async run(k) {
    const w = await k.wonJob({ name: 'Kitchen extension', deposit: 20, retention: 10 });
    const deposit = w.rows.find(r => r.number.startsWith('INV'));
    k.check('Deposit invoice', deposit.total, 2000);
    await k.api('PATCH', `records/arInvoices/${deposit.id}`, { status: 'ISSUED' });
    let sums = await claim(k, w.job.id, 40);
    k.ok(`Claim 1 of 40% should be 4,000 less 400 retention and 800 deposit, 2,800. Myla shows: ${sums}`, /US\$400\b/.test(sums) && /US\$800\b/.test(sums) && /Invoice total US\$2,800\b/.test(sums));
    await k.shot('05-claim');
    sums = await claim(k, w.job.id, 100);
    k.ok(`Claim 2 up to 100% should be 6,000 less 600 retention and 1,200 deposit, 4,200. Myla shows: ${sums}`, /US\$600\b/.test(sums) && /US\$1,200\b/.test(sums) && /Invoice total US\$4,200\b/.test(sums));
    await k.go(`projects/${w.job.id}?tab=finances`);
    await k.sees(['Claimed to date US$10,000', 'Retention held US$1,000', 'Outstanding US$9,000']);
    for (const [left, status] of [[500, 'half'], [0, 'rest']]) {
      await k.go(`projects/${w.job.id}?tab=finances`);
      await k.press('More job actions'); await k.settle(200); await k.button('Release retention').last().click();
      const box = k.page.getByLabel(/Amount to release/);
      k.check(`Amount offered for the ${status} of the retention`, Number(await box.inputValue()), 500);
      await k.press('Create draft invoice'); await k.page.waitForURL(/arInvoices\?open=/); await k.settle();
      await pressAndConfirm(k, 'Mark as sent');
      k.check('Retention left', (await k.finance(w.job.id)).retention.left, left);
    }
    await k.go(`projects/${w.job.id}?tab=finances`); await k.sees(['Retention held US$0', 'Outstanding US$10,000']); await k.shot('05-released');
    const all = (await k.list('arInvoices')).filter(i => i.projectId === w.job.id);
    k.check('All invoices on the job', all.reduce((t, i) => t + Number(i.total), 0), 10000);
  } },

  { n: 6, name: 'Extra work: variation approved, contract value and finish date move', async run(k, s) {
    const p = k.page;
    await s.allSections(k);
    const end = day(60), w = await k.wonJob({ name: 'Workshop roof', endDate: end });
    await k.go(`projects/${w.job.id}?tab=finances`);
    await k.press('More job actions'); await k.press('Add a variation');
    await p.getByLabel(/^Description/).fill('Second water tank');
    await p.getByLabel(/^Extra time/).fill('14');
    await p.getByLabel(/^Markup/).fill('15');
    await p.getByLabel('Work, line 1').fill('Tank and stand');
    await p.getByLabel(/^Unit cost/).first().fill('1000'); await k.settle(300);
    await k.sees(['This variation US$1,150', 'Contract after approval US$11,150', 'Budget after approval US$11,000']);
    await k.shot('06-variation');
    const from = Date.now() - 2000;
    await k.press('Send for approval'); await sendEmail(k);
    k.check('Contract before the client answers', (await k.finance(w.job.id)).claim.contract, 10000);
    const mail = await k.mail(s.client, /variation/i, from), link = mail.Text.match(/https?:\S*variation-approval\S*/)[0];
    const guest = await open(k.size);
    try {
      await guest.page.goto(link);
      await guest.page.getByLabel('Your name').fill('Mrs Moyo');
      const words = await guest.page.locator('body').innerText();
      k.ok('The client sees the builder’s cost', !words.includes('1,000'));
      await guest.page.getByRole('button', { name: 'Approve US$1,150' }).click();
      await guest.page.getByText('This variation is approved').waitFor();
    } finally { await guest.browser.close(); }
    await k.go(`projects/${w.job.id}?tab=finances`); await k.sees('Contract value US$11,150');
    k.check('Finish date', String((await k.get('projects', w.job.id)).endDate).slice(0, 10), day(74));
    const f = await k.finance(w.job.id);
    k.check('Next claim is worked out from', f.claim.contract, 11150);
  } },

  { n: 7, name: 'Buying: order, short delivery, supplier’s bill, pay it', async run(k, s) {
    await s.allSections(k);
    const w = await k.wonJob({ name: 'Durawall' });
    await k.go('m/vendors?new=1'); await type(k, 'name', 'Halsted'); await saveForm(k);
    await k.go('m/purchaseOrders?new=1');
    await pick(k, 'projectId', 'Durawall'); await pick(k, 'vendorId', 'Halsted'); await type(k, 'name', 'Cement order');
    await k.page.getByLabel('Line 1 item', { exact: true }).fill('Cement 50kg');
    await k.page.getByLabel('Line 1 quantity').fill('100');
    await k.page.getByLabel('Line 1 unit price').fill('12.50');
    await saveForm(k);
    const po = (await k.list('purchaseOrders'))[0];
    k.check('Order value', po.amount, 1250);
    await k.go(`m/purchaseOrders?open=${po.id}`); await pressAndConfirm(k, 'Send for approval');
    await k.go('my-work'); await k.press('Approve'); await k.settle(700);
    k.check('Order status', (await k.get('purchaseOrders', po.id)).status, 'APPROVED');
    await k.go(`m/purchaseOrders?open=${po.id}`); await k.press('Record delivery');
    await k.page.getByLabel('Line 1 quantity').fill('90'); await saveForm(k);
    k.check('Order after a short delivery', (await k.get('purchaseOrders', po.id)).status, 'PARTIALLY_RECEIVED');
    await k.go(`m/purchaseOrders?open=${po.id}`); await k.press('Enter supplier bill'); await k.settle();
    k.check('Bill for the 90 bags that came', Number(await field(k, 'total').locator('input').inputValue()), 1125);
    await type(k, 'vendorInvoiceNo', 'H-771'); await k.shot('07-bill'); await saveForm(k);
    const bill = (await k.list('apBills'))[0];
    await k.go(`m/apBills?open=${bill.id}`); await pressAndConfirm(k, 'Mark as ready to pay');
    await k.go('dashboard'); await k.sees('You owe suppliers US$1,125');
    await k.go(`projects/${w.job.id}`); await k.sees(['Cost to date US$1,125', 'Ordered, not yet billed US$125']);
    await k.go('three-way-match'); await k.sees(/Quantities differ|short/i);
    for (const [pay, left] of [[625, 500], [500, 0]]) {
      await k.go(`m/apBills?open=${bill.id}`); await k.press('Record payment'); await k.settle();
      k.check('Payment offered', Number(await field(k, 'amount').locator('input').inputValue()), pay + left);
      await type(k, 'amount', pay); await saveForm(k);
      const b = await k.get('apBills', bill.id);
      k.check('Still owed on the bill', Number(b.total) - Number(b.amountPaid), left);
    }
    k.check('Bill status', (await k.get('apBills', bill.id)).status, 'PAID');
    await k.go('dashboard'); await k.sees('You owe suppliers US$0');
    await k.go(`projects/${w.job.id}`); await k.sees('Cost to date US$1,125');
  } },

  { n: 8, name: 'Wages: approve a time sheet, pay the worker, see the cost on the job', async run(k, s) {
    await s.allSections(k);
    const w = await k.wonJob({ name: 'Cottage' }), today = new Date(`${day()}T00:00:00Z`);
    const monday = day(-((today.getUTCDay() + 6) % 7) - 7), sunday = day(-((today.getUTCDay() + 6) % 7) - 1);
    await k.go('m/employees?new=1'); await type(k, 'name', 'Farai Builder');
    await field(k, 'payBasis').locator('select').selectOption({ label: 'Hourly' }); await type(k, 'basicSalary', '2.50'); await saveForm(k);
    await k.go('m/timesheets?new=1'); await pick(k, 'employeeId', 'Farai'); await pick(k, 'projectId', 'Cottage');
    await type(k, 'weekStart', monday); await type(k, 'regularHours', 40); await type(k, 'overtimeHours', 4); await saveForm(k);
    const t = (await k.list('timesheets'))[0];
    await k.go(`m/timesheets?open=${t.id}`); await pressAndConfirm(k, 'Send for approval');
    await k.go(`projects/${w.job.id}`); await k.sees('Cost to date US$0');
    await k.go('my-work'); await k.press('Approve'); await k.settle(700);
    k.check('Time sheet status', (await k.get('timesheets', t.id)).status, 'APPROVED');
    await k.go(`projects/${w.job.id}`); await k.sees('Cost to date US$115');
    await k.go('m/payRuns?new=1'); await type(k, 'name', 'Last week'); await type(k, 'periodStart', monday); await type(k, 'periodEnd', sunday);
    await field(k, 'currency').locator('select').selectOption('USD');
    await k.press('Add all staff'); await k.settle();
    await k.page.getByLabel('Person 1 deductions').fill('15');
    await k.sees(['Gross 115.00', 'Deductions 15.00', 'Take-home USD 100.00']); await k.shot('08-wages'); await saveForm(k);
    const r = (await k.list('payRuns'))[0];
    await k.go(`m/payRuns?open=${r.id}`);
    const [slip] = await Promise.all([k.page.waitForEvent('download'), k.page.getByLabel(/^Download payslip for/).first().click()]);
    const words = await pdfText(fs.readFileSync(await slip.path()), `${k.size}-payslip`);
    k.ok('The payslip does not name the worker with 115 pay, 15 off and 100 to take home', ['Farai Builder', '115', '15', '100'].every(x => words.includes(x)));
    if (!(await k.button(/paid/i).count())) k.later('Wages have no “Mark as paid” button. The status is changed inside the edit form.');
    await k.press('Edit record'); await k.settle();
    await field(k, 'status').locator('select').selectOption('PAID'); await saveForm(k);
    const paid = await k.get('payRuns', r.id);
    k.check('Wages status', paid.status, 'PAID'); k.check('Take-home pay', paid.netPay, 100);
    await k.go(`projects/${w.job.id}`); await k.sees('Cost to date US$115');
  } },

  { n: 9, name: 'Logins: site staff and clients see only what they should', async run(k, s) {
    await s.allSections(k);
    const mine = await k.wonJob({ name: 'Garage' }), other = await k.wonJob({ name: 'Secret house' });
    // What the job really costs: a 3,000 supplier bill.
    await k.make('apBills', { name: 'Steel', projectId: mine.job.id, supplierName: 'Steel shop', vendorInvoiceNo: 'S-1', billDate: day(), dueDate: day(30), amount: 3000, total: 3000, status: 'ISSUED' });
    await k.make('arInvoices', { name: 'Private invoice', projectId: other.job.id, clientId: other.client.id, invoiceDate: day(), dueDate: day(30), currency: 'USD', amount: 777, total: 777, status: 'ISSUED', items: [{ description: 'Work', qty: 1, unitPrice: 777, total: 777 }] });
    const p = k.page, choose = word => p.locator('main select').filter({ has: p.locator('option', { hasText: word }) });
    const invite = async (name, email, role, word, choice) => {
      await k.go('users');
      await p.getByPlaceholder('Jane Moyo').fill(name); await p.getByPlaceholder('jane@company.co.zw').fill(email);
      await choose('Client (portal)').first().selectOption({ label: role });
      await choose(word).selectOption({ label: choice });
      await k.press('Send invitation'); await k.sees('Invitation sent');
      const mail = await k.mail(email, /Invitation/), guest = await open(k.size), q = guest.page;
      await q.goto(mail.Text.match(/https?:\S*accept-invite\S*/)[0]);
      await q.locator('input[type=password]').first().waitFor();
      for (const i of await q.locator('input[type=password]').all()) await i.fill(PASSWORD);
      await q.getByRole('button', { name: 'Accept invitation' }).click();
      await q.getByText('Invitation accepted').waitFor();
      await q.goto('/login'); await q.locator('input[type=email]').fill(email); await q.locator('input[type=password]').fill(PASSWORD);
      await q.getByRole('button', { name: /^sign in/i }).last().click();
      await q.waitForURL(/dashboard/, { timeout: 20000 });
      await q.waitForLoadState('networkidle').catch(() => {}); await q.waitForTimeout(500);
      return guest;
    };
    const problems = [];
    const say = (what, yes) => { if (!yes) problems.push(what); };
    const look = async (guest, to) => { await guest.page.goto(`/${k.org}/${to}`); await guest.page.waitForLoadState('networkidle').catch(() => {}); await guest.page.waitForTimeout(700); return (await guest.page.locator('body').innerText()).replace(/\s+/g, ' '); };
    const rows = (guest, r) => k.api('GET', `records/${r}?pageSize=100`, undefined, guest.context);
    const closed = async (guest, who, lists) => { for (const r of lists) { const x = await rows(guest, r); say(`${who} can open ${r}`, x.status === 403); } };

    const site = await invite('Sam Foreman', `foreman-${s.tag}@myla.test`, 'Site supervisor / foreman', 'No job yet', 'Garage');
    try {
      const home = await look(site, 'dashboard'), job = await look(site, `projects/${mine.job.id}`);
      say('Site staff do not see the job they were given', home.includes('Garage') && job.includes('Garage'));
      say('Site staff see another job', !home.includes('Secret house') && !((await rows(site, 'projects')).rows || []).some(r => r.name === 'Secret house'));
      say('Site staff can open another job by its address', !(await look(site, `projects/${other.job.id}`)).includes('US$'));
      await closed(site, 'Site staff', ['arInvoices', 'payments', 'apBills', 'payRuns', 'employees', 'estimates']);
      const shown = job.match(/Cost to date (US\$[\d,.]+)/)?.[1];
      say(`Site staff are shown a wrong job cost: ${shown}, when the job has cost US$3,000`, !shown || shown === 'US$3,000');
      if (/Contract value US\$/.test(job)) k.later('Site staff can see the contract value of their job.');
      await site.page.goto(`/${k.org}/projects/${mine.job.id}`); await site.page.waitForTimeout(2000); await site.page.screenshot({ path: path.join(LAB, 'shots', `${k.size}-09-foreman.png`) });
    } finally { await site.browser.close(); }

    const portal = await invite('Garage Client', `portal-${s.tag}@myla.test`, 'Client (portal)', 'Select a client', 'Garage client');
    try {
      const home = await look(portal, 'dashboard'), job = await look(portal, `projects/${mine.job.id}`);
      say('The client does not see their job and its price', home.includes('Garage') && job.includes('Contract value US$10,000'));
      say('The client sees another client’s job', !home.includes('Secret house') && !((await rows(portal, 'projects')).rows || []).some(r => r.name === 'Secret house'));
      say('The client sees another client’s invoice', !((await rows(portal, 'arInvoices')).rows || []).length);
      say('The client can open another client’s job by its address', !(await look(portal, `projects/${other.job.id}`)).includes('US$'));
      say('The client sees what the job costs the builder', !/Cost to date|Budget used|US\$3,000/.test(job));
      const sent = await k.api('GET', `projects/${mine.job.id}`, undefined, portal.context);
      say('The builder’s cost or budget is sent to the client’s browser', !sent.cost && !sent.finance && !['budget', 'costToDate', 'proposedEstimateCost'].some(x => Number(sent.project?.[x]) > 0));
      await closed(portal, 'The client', ['apBills', 'payRuns', 'employees', 'estimates', 'purchaseOrders', 'timesheets', 'budgets', 'expenses']);
    } finally { await portal.browser.close(); }
    k.ok(problems.join('. '), !problems.length);
  } },

  { n: 10, name: 'Finish: close the job with warnings, see the final profit', async run(k, s) {
    await s.allSections(k);
    // Costs of 8,000 and a 25% markup make a price of 10,000. In the end it costs only 6,200.
    const w = await k.wonJob({ name: 'Finished house', lines: [['Materials', 4800], ['Labour', 3200]], markup: 25 }), id = w.job.id;
    const f = (await k.api('GET', `projects/${id}/claims`)).claim, entry = Object.fromEntries(f.rows.map(r => [`work:${r.name}`, 100]));
    const inv = (await k.api('POST', `projects/${id}/claims`, { document: 'invoice', entry, previous: 0, retentionPct: 0, vatPct: 0, finish: true, periodEnd: day(), dueDate: day(30) })).row;
    k.check('Final claim', inv.total, 10000);
    await k.make('apBills', { name: 'Roof sheets', projectId: id, supplierName: 'Roof shop', vendorInvoiceNo: 'R-9', billDate: day(), dueDate: day(30), amount: 6200, total: 6200, status: 'ISSUED' });
    await receive(k, inv.id, 9000);
    await k.go(`projects/${id}`); await k.press('More job actions'); await k.press('Close job');
    await k.sees(['Invoices not fully paid', '1,000', 'Supplier bills not paid', 'US$6,200']); await k.shot('10-close');
    const close = k.button('Close job').last();
    k.ok('The job can be closed without accepting the warnings', await close.isDisabled());
    await k.page.getByText('Close with unresolved items.').click();
    if (await close.isDisabled()) await k.page.locator('textarea').locator('visible=true').last().fill('Handed over.');
    await close.click(); await k.sees('Job closed'); await k.settle();
    k.check('Job status', (await k.get('projects', id)).status, 'CLOSED');
    await k.go(`projects/${id}`); await k.sees(['Cost to date US$6,200', 'Contract value US$10,000', 'Outstanding US$1,000']);
    await k.go('profitability'); await k.sees('Finished house'); await k.shot('10-profit');
    const job = (await k.api('GET', 'profitability')).jobs.find(x => x.id === id);
    k.check('Final profit of a closed job on the Job profitability page', job.forecastMargin, 3800);
  } },
];
