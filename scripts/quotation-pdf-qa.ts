import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { PDFDocument } from 'pdf-lib';
const require = createRequire(import.meta.url);
let row:any;
const mocks:Record<string,any>={
 '@/lib/auth':{apiAuth:async()=>({orgId:'qa',role:'OWNER',config:{},org:{name:'QA TEST',baseCurrency:'USD'}})},
 '@/lib/records':{getRecord:async(_org:string,resource:string)=>resource==='estimates'?row:null},
 '@/lib/guard':{readGuard:()=>null,capabilityGuard:()=>null},
 '@/lib/access':{buildScope:async()=>({})},
};
function load(path:string){
 const code=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 const loaded:any={};
 vm.runInThisContext(`(function(exports, require) {${code}\n})`)(loaded,(id:string)=>mocks[id]??require(id.startsWith('@/')?resolve('src',id.slice(2)):id));
 return loaded;
}
mocks['@/lib/document-model']=load('src/lib/document-model.ts');
mocks['@/lib/document-pdf']=load('src/lib/document-pdf.ts');
const exports=load('src/app/api/[org]/pdf/[resource]/[id]/route.ts');
async function main(){
 const call=()=>exports.GET(new Request('http://qa.invalid/pdf'),{params:Promise.resolve({org:'qa',resource:'estimates',id:'quote'})});
 row={id:'quote',number:'QA-QUOTE',name:'QA roof',status:'SUBMITTED',total:200,currency:'USD',scope:'Repair'};
 let response=await call();assert.equal(response.status,422);assert.ok((await response.json()).errors.submittedDate);
 row={...row,submittedDate:'2026-11-29',validUntil:'2026-12-13',submissionReviewed:true};
 for(const variant of [{},{noExpiry:true,validUntil:null},{status:'DRAFT',submittedDate:null,validUntil:null,submissionReviewed:false}]){
  const saved=row;row={...row,...variant};response=await call();assert.equal(response.status,200);
  const bytes=new Uint8Array(await response.arrayBuffer());assert.equal(Buffer.from(bytes.subarray(0,4)).toString(),'%PDF');
  assert.ok(response.headers.get('content-disposition')?.includes('attachment'));
  const pdf=await PDFDocument.load(bytes);assert.ok(pdf.getPageCount()>=1);
  row=saved;
 }
 const pages=async(count:number)=>{row={...row,total:count*100,items:Array.from({length:count},(_,i)=>({description:`Work ${i+1}`,qty:1,unitPrice:100,total:100}))};
  const res=await call();assert.equal(res.status,200);return (await PDFDocument.load(new Uint8Array(await res.arrayBuffer()))).getPageCount();};
 // Each A4 page holds a few dozen lines, so a cut list would show as too few pages.
 const p80=await pages(80),p214=await pages(214);assert.ok(p214>=p80+3,`214 lines on ${p214} pages, 80 on ${p80}`);
 console.log('PASS: real PDF route produces parseable PDF bytes for complete dated/no-expiry quotes and incomplete drafts; blocks incomplete submitted quotes. Auth, scope and record reads mocked, not live access testing.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
