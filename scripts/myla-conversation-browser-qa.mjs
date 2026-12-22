import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {mkdir,readFile,readdir} from 'node:fs/promises';
const dir='.arena/myla-conversation';await mkdir(dir,{recursive:true});
await build({entryPoints:['scripts/fixtures/myla-conversation.tsx'],bundle:true,outfile:`${dir}/fixture.js`,platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"','process.env':'{}'}});
const css=(await Promise.all((await readdir('.next/static/css')).filter(f=>f.endsWith('.css')).map(f=>readFile(`.next/static/css/${f}`,'utf8')))).join('\n');
const browser=await chromium.launch({headless:true,executablePath:process.env.MOBILE_QA_CHROMIUM||'/tmp/chromium',args:['--no-sandbox']});
let prepared=0,approved=0,cancelled=0;
try{
 const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('http://myla.test/**',async route=>{
  const req=route.request(),url=new URL(req.url());let data;
  if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<html><body><div id="fixture-root"></div></body></html>'});
  if(url.pathname.endsWith('/meta'))data={role:'OWNER',config:{modules:['crm'],resources:['clients']}};
  else if(url.pathname.endsWith('/actions/draft'))data={draft:{values:{phone:'+263771234567'},questions:[],complete:true,candidates:[{id:'c1',title:'Eastern Roofing Harare',number:'CLI-1',status:'ACTIVE'},{id:'c2',title:'Eastern Roofing Mutare',number:'CLI-2',status:'ACTIVE'}]}};
  else if(url.pathname.endsWith('/records/clients/c2'))data={row:{id:'c2',title:'Eastern Roofing Mutare',name:'Eastern Roofing Mutare',number:'CLI-2',phone:'+263770000000',status:'ACTIVE',updatedAt:'v1'}};
  else if(url.searchParams.get('mode')==='refs')data={options:[{value:'c2',label:'CLI-2 Eastern Roofing Mutare'}]};
  else if(url.pathname.endsWith('/ai/actions')){
   const body=req.postDataJSON();assert.equal(body.targetId,'c2');assert.equal(body.expectedUpdatedAt,'v1');assert.deepEqual(body.values,{phone:'+263771234567'});prepared++;
   data={proposal:{id:'proposal',operation:'update',register:'Clients',record:'CLI-2 Eastern Roofing Mutare',expiresAt:new Date(Date.now()+600000).toISOString(),warning:'Nothing changes until you approve.',changes:[{label:'Phone / mobile',before:'+263770000000',after:'+263771234567'}]}};
  }else if(url.pathname.endsWith('/ai/actions/proposal')){
   const body=req.postDataJSON();if(body.cancel===true)cancelled++;else{assert.equal(body.approve,true);approved++;}data={ok:true,operation:'update',resource:'clients',id:'c2'};
  }else throw Error(`Unexpected request ${url}`);
  await route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
 });
 await page.goto('http://myla.test/');await page.addStyleTag({content:css});await page.addScriptTag({path:`${dir}/fixture.js`});
 await page.getByRole('heading',{name:'Select the correct client'}).waitFor();
 assert.equal(prepared,0);assert.equal(approved,0);
 await page.getByRole('button',{name:/Eastern Roofing Mutare/}).click();
 await page.getByRole('heading',{name:'Update Eastern Roofing Mutare’s phone?'}).waitFor();
 await page.getByRole('cell',{name:'+263770000000'}).waitFor();await page.getByRole('cell',{name:'+263771234567'}).waitFor();
 assert.equal(prepared,1);assert.equal(approved,0);
 // Editing opens the same form with the requested value, and reviews it again.
 await page.getByRole('button',{name:'Edit',exact:true}).click();
 const phone=page.locator('[data-field-key=phone] input');await phone.waitFor();assert.equal(await phone.inputValue(),'+263771234567');
 assert.equal(cancelled,1);await page.getByRole('button',{name:'Review',exact:true}).click();
 await page.getByRole('heading',{name:'Update Eastern Roofing Mutare’s phone?'}).waitFor();assert.equal(prepared,2);assert.equal(approved,0);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.screenshot({path:`${dir}/review-mobile.png`,fullPage:true});
 await page.getByRole('button',{name:'Approve change',exact:true}).click();
 const saved=page.getByRole('link',{name:'Open client'});await page.getByRole('heading',{name:'Eastern Roofing Mutare’s phone updated'}).waitFor();assert.equal(approved,1);
 assert.equal(await saved.getAttribute('href'),'/fixture/m/clients?open=c2');
 assert.deepEqual(errors,[]);
 console.log('PASS actual mobile action/form/review UI with mocked API: extracted phone prefill, duplicate disambiguation, no mutation before approval, selected ID/version, before-after review and source link. Not live authentication/database/model test.');
}finally{await browser.close();}
