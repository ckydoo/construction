import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const origin=process.env.MOBILE_QA_ORIGIN||'http://127.0.0.1:3000';
const browser=await chromium.launch({headless:true,...(process.env.MOBILE_QA_CHROMIUM?{executablePath:process.env.MOBILE_QA_CHROMIUM,args:['--no-sandbox']}: {})});
try{
 const page=await browser.newPage();
 for(const width of [320,390,430]){
  await page.setViewportSize({width,height:844});await page.goto(`${origin}/login`);
  await page.getByRole('heading',{name:'Welcome back'}).waitFor();
  assert.equal(await page.locator('input[aria-label="Password"]').getAttribute('placeholder'),'Enter your password');
  assert.equal(await page.locator('input[aria-label="Password"]').inputValue(),'');
  await page.getByRole('textbox',{name:'Work email'}).fill('qa@example.test');
  await page.getByRole('button',{name:'Create account',exact:true}).click();
  await page.getByRole('textbox',{name:'Your full name'}).fill('QA User');
  assert.equal(await page.getByRole('textbox',{name:'Work email'}).inputValue(),'qa@example.test');
  assert.equal(await page.locator('input[aria-label="Password"]').getAttribute('autocomplete'),'new-password');
  assert.equal(await page.locator('input[aria-label="Password"]').getAttribute('placeholder'),'Create a password');
  assert.doesNotMatch(await page.locator('body').innerText(),/draft|pending approval/i);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  const popupEvent=page.waitForEvent('popup');await page.getByRole('link',{name:/Terms of use/}).click();const popup=await popupEvent;
  await popup.getByRole('heading',{name:'Terms of use',exact:true}).waitFor();
  assert.doesNotMatch(await popup.locator('body').innerText(),/draft|pending approval/i);await popup.close();
  assert.equal(await page.getByRole('textbox',{name:'Your full name'}).inputValue(),'QA User');
 }
 for(const [route,title] of [['terms','Terms of use'],['privacy','Privacy notice'],['refunds','Refunds and cancellation']]){
  const response=await page.goto(`${origin}/legal/${route}`);assert.equal(response.status(),200);
  await page.getByRole('heading',{name:title,exact:true}).waitFor();
  const text=await page.locator('main').innerText();assert.match(text,/In force from \d{1,2} \w+ \d{4}/);assert.doesNotMatch(text,/draft|pending approval|undefined/i);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.match(await page.locator('meta[name="robots"]').getAttribute('content'),/noindex/);
 }
 assert.equal((await page.goto(`${origin}/legal/unknown`)).status(),404);
 console.log('PASS: mobile sign-in/register layout, labelled fields, retained values across view switch/legal tabs, legal pages public 200 + noindex, unknown document 404. No accounts created or live authentication tested.');
}finally{await browser.close();}
