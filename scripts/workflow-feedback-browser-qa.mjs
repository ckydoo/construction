import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {mkdir,readFile,readdir} from 'node:fs/promises';
const dir='.arena/workflow-feedback';await mkdir(dir,{recursive:true});
await build({entryPoints:['scripts/fixtures/workflow-feedback.tsx'],bundle:true,outfile:`${dir}/fixture.js`,platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"','process.env':'{}'},plugins:[{name:'test-context',setup(b){
 b.onResolve({filter:/Providers$/},()=>({path:'toast',namespace:'mock'}));
 b.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'mock'}));
 b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:a.path==='toast'?'export const useToast=()=>({push:()=>{}});':'export const useRouter=()=>({push:()=>{}});',loader:'js'}));
}}]});
const css=(await Promise.all((await readdir('.next/static/css')).filter(f=>f.endsWith('.css')).map(f=>readFile(`.next/static/css/${f}`,'utf8')))).join('\n');
const browser=await chromium.launch({headless:true,executablePath:'/tmp/chromium',args:['--no-sandbox']});
try{for(const width of [390,1280]){
 const page=await browser.newPage({viewport:{width,height:900}});const errors=[];page.on('pageerror',e=>errors.push(e.message));let posts=0;let release;let failConversion=false;let searchFail=false;
 const waiting=new Promise(resolve=>release=resolve);
 await page.route('https://myla.test/**',async route=>{const req=route.request(),url=new URL(req.url());
  if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<html><body><div id="fixture-root"></div></body></html>'});
  if(url.pathname.endsWith('/convert')){await waiting;return route.fulfill({status:failConversion?503:200,contentType:'application/json',body:JSON.stringify(failConversion?{error:'Service unavailable'}:{chain:[{id:'estimates',short:'Quotation',state:'current',record:{number:'EST-0002'}}],options:[]})});}
  if(searchFail&&url.searchParams.get('mode')==='refs'&&url.searchParams.has('q'))return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Search unavailable'})});
  if(url.pathname.endsWith('/receipts')){posts++;return route.fulfill({status:422,contentType:'application/json',body:JSON.stringify({error:'This invoice is already settled.'})});}
  return route.fulfill({contentType:'application/json',body:JSON.stringify({options:[{value:'c1',label:'QA client'}]})});
 });
 async function mount(query=''){await page.goto(`https://myla.test/${query}`);await page.addStyleTag({content:css});await page.addScriptTag({path:`${dir}/fixture.js`});}
 await mount();await page.getByLabel('Method',{exact:true}).selectOption('Cash');await page.getByRole('button',{name:'Record payment',exact:true}).click();
 await page.getByText('Enter a valid receipt date.',{exact:true}).waitFor();
 const date=page.getByLabel('Receipt date',{exact:true});assert.equal(await date.getAttribute('aria-invalid'),'true');await page.waitForFunction(()=>document.activeElement?.getAttribute('type')==='date');assert.equal(posts,0);
 await date.fill('2026-11-18');await page.getByRole('button',{name:'Record payment',exact:true}).click();await page.getByRole('alert').filter({hasText:'This invoice is already settled.'}).waitFor();await page.waitForFunction(()=>document.activeElement?.getAttribute('role')==='alert');assert.equal(posts,1);assert.equal(await date.inputValue(),'2026-11-18');
 searchFail=true;await page.getByLabel('Client',{exact:true}).fill('unavailable');await page.getByRole('button',{name:'Retry search'}).waitFor();assert.equal(await page.getByText('No matches — try a different word.',{exact:true}).count(),0);
 await mount('?convert');await page.getByText('Loading…',{exact:true}).first().waitFor();assert.equal(await page.getByText('0 stages',{exact:true}).count(),0);assert.equal(await page.getByText('0 available',{exact:true}).count(),0);release();await page.getByText('1 stages',{exact:true}).waitFor();await page.getByText('0 available',{exact:true}).waitFor();
 failConversion=true;await mount('?convert');await page.getByText('Unavailable',{exact:true}).first().waitFor();assert.equal(await page.getByText('0 available',{exact:true}).count(),0);await page.getByRole('button',{name:'Try again'}).waitFor();
 await mount('?form');await page.getByRole('button',{name:'Create Test record'}).click();await page.getByRole('alert').waitFor();await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-invalid')==='true');assert.ok(await page.getByLabel('Record name',{exact:false}).getAttribute('aria-describedby'));
 assert.deepEqual(errors,[]);await page.close();
}console.log('PASS actual receipt and conversion components at 390/1280: blank-date inline error/focus/no POST; server error visible/focused with retained values; delayed/empty/error conversion states. Mock transport, no live writes.');}finally{await browser.close();}
