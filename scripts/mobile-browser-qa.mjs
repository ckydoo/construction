// Local-only visual/interaction checks. Does not authenticate or write workspace records.
import assert from 'node:assert/strict';
import {readFile,readdir,mkdir} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium} from 'playwright';
const origin=process.env.MOBILE_QA_ORIGIN||'http://127.0.0.1:3000';
const dir='.arena/mobile-review';await mkdir(dir,{recursive:true});
await build({entryPoints:['scripts/fixtures/mobile-design.tsx'],bundle:true,outfile:`${dir}/fixture.js`,platform:'browser',jsx:'automatic',plugins:[{name:'fixture-links',setup(b){b.onResolve({filter:/^next\/link$/},()=>({path:'fixture-link',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`import React from 'react';export default function Link({children,...props}){return React.createElement('a',props,children)}`,loader:'js',resolveDir:process.cwd()}));}}]});
const css=(await Promise.all((await readdir('.next/static/css')).filter(f=>f.endsWith('.css')).map(f=>readFile(`.next/static/css/${f}`,'utf8')))).join('\n');
const browser=await chromium.launch({headless:true,...(process.env.MOBILE_QA_CHROMIUM?{executablePath:process.env.MOBILE_QA_CHROMIUM,args:['--no-sandbox']}: {})});
try{
 const page=await browser.newPage();
 for(const width of [320,390,430,768,1280]){
  await page.setViewportSize({width,height:844});await page.goto(`${origin}/login`,{waitUntil:'networkidle'});
  await page.getByRole('heading',{name:'Welcome back'}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`login overflow ${width}`);
  await page.locator('input[type=email]').fill('qa@example.test');
  await page.getByRole('button',{name:'Forgot password?',exact:true}).click();
  assert.equal(await page.locator('input[type=email]').inputValue(),'qa@example.test');
  await page.getByRole('button',{name:'Back to sign in'}).click();
  await page.screenshot({path:`${dir}/sign-in-${width}.png`,fullPage:true});
 }
 await page.setViewportSize({width:390,height:844});
 await page.goto(`${origin}/login`);
 await page.setContent(`<html><head><base href="${origin}"></head><body><div id="fixture-root"></div></body></html>`);
 await page.addStyleTag({content:css});await page.addScriptTag({path:`${dir}/fixture.js`});
 for(const dark of [false,true]){
  await page.evaluate(d=>document.documentElement.classList.toggle('dark',d),dark);
  await page.getByRole('button',{name:'Open menu fixture'}).click();
  await page.getByRole('dialog').waitFor();
  await page.getByRole('link',{name:'Help & support',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'menu overflow');
  assert.equal(await page.locator('a[href="/fixture/m/tasks"]').count(),1);
  await page.screenshot({path:`${dir}/menu-${dark?'dark':'light'}.png`,fullPage:true});
  await page.getByRole('button',{name:'Close menu'}).focus();await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'Sign out','focus wraps');
  await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'detached'});
 }
 await page.getByRole('button',{name:'Open menu fixture'}).click();await page.getByRole('button',{name:'Sign out',exact:true}).click();
 await page.getByText('Fixture signed out',{exact:true}).waitFor();
 console.log('PASS: local sign-in layout at 320/390/430/768/1280px, recovery-view email retention; isolated menu light/dark, visible links, focus wrap, Escape and mocked sign-out. No authenticated backend, device or CAPTCHA verification.');
}finally{await browser.close();}
