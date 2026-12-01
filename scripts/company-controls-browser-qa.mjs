import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {mkdir,readFile,readdir} from 'node:fs/promises';
const dir='.arena/company-controls';await mkdir(dir,{recursive:true});
await build({entryPoints:['scripts/fixtures/company-controls.tsx'],bundle:true,outfile:`${dir}/fixture.js`,platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"','process.env':'{}'}});
const css=(await Promise.all((await readdir('.next/static/css')).filter(f=>f.endsWith('.css')).map(f=>readFile(`.next/static/css/${f}`,'utf8')))).join('\n');
const browser=await chromium.launch({headless:true,executablePath:process.env.MOBILE_QA_CHROMIUM||'/tmp/chromium',args:['--no-sandbox']});
try{for(const width of [390,1280]){
 const page=await browser.newPage({viewport:{width,height:900}});const errors=[];page.on('pageerror',error=>{errors.push(error.message);console.error('Browser runtime:',error.message);});
 let state='active',reject=true,posts=0,incomplete=false;
 await page.route('http://myla.test/**',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<html><body><div id="fixture-root"></div></body></html>'});
  if(url.pathname!=='/api/company/company-a')return route.fulfill({status:404,body:''});
  if(url.searchParams.has('export'))return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'manifest'})+'\n'+JSON.stringify(incomplete?{type:'error'}:{type:'complete',files:0})+'\n'});
  if(request.method()==='POST'){
   posts++;const body=request.postDataJSON();assert.equal(body.confirmation,'company-a');
   if(reject)return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:'Dependency check failed; nothing deleted.'})});
   state=body.action==='reactivate'?'active':'deactivated';
  }
  return route.fulfill({contentType:'application/json',body:JSON.stringify({id:'company-id',slug:'company-a',name:'Company A',state})});
 });
 await page.goto('http://myla.test/');await page.addStyleTag({content:css});await page.addScriptTag({path:`${dir}/fixture.js`});
 const download=page.getByRole('button',{name:'Download company export'});await download.waitFor();assert.ok(await download.isDisabled());
 await page.getByRole('button',{name:'Deactivate company',exact:true}).click();
 const confirm=page.getByRole('button',{name:'Confirm deactivate'});assert.ok(await confirm.isDisabled());
 await page.getByLabel(/Type company-a exactly/).fill('company-a');await confirm.click();await page.getByRole('alert').waitFor();
 await page.waitForFunction(()=>document.activeElement?.getAttribute('role')==='alert');assert.equal(await page.getByLabel(/Type company-a exactly/).inputValue(),'company-a');assert.equal(posts,1);
 reject=false;await confirm.click();await page.waitForFunction(()=>document.body.textContent.includes('Company deactivated.'));
 incomplete=true;await download.click();await page.getByRole('alert').waitFor();assert.match(await page.getByRole('alert').textContent(),/incomplete/i);
 incomplete=false;const event=page.waitForEvent('download');await download.click();const file=await event;assert.equal(file.suggestedFilename(),'company-a-company-export.ndjson');
 await page.getByRole('button',{name:'Reactivate company',exact:true}).click();await page.getByLabel(/Type company-a exactly/).fill('company-a');await page.getByRole('button',{name:'Confirm reactivate'}).click();await page.waitForFunction(()=>document.body.textContent.includes('Company reactivated.'));
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);await page.close();
}console.log('PASS actual Company controls mobile/desktop: typed confirmation, focused failure, retained input, deactivate/reactivate, incomplete-export rejection, real download event, no overflow/runtime errors. Mock API.');}finally{await browser.close();}
