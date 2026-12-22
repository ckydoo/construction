import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import {receiptFormErrors} from '../src/lib/receipt-form-validation';
function load(path:string,mocks:Record<string,any>){const exports:any={};vm.runInNewContext(ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:(name:string)=>{assert.ok(name in mocks,name);return mocks[name];},console});return exports;}
async function main(){
 const receipt={name:'Receipt',clientId:'client',paymentDate:'2026-11-18',currency:'USD',method:'Cash',amount:'5.00'};
 assert.deepEqual(receiptFormErrors(receipt,[]),{});
 for(const date of ['', '2026-02-30'])assert.ok(receiptFormErrors({...receipt,paymentDate:date},[]).paymentDate);
 for(const amount of ['0','-1','NaN','5.001'])assert.ok(receiptFormErrors({...receipt,amount},[]).amount);
 assert.ok(receiptFormErrors(receipt,[{invoiceId:'i',amount:'6'}]).allocations);
 assert.ok(receiptFormErrors(receipt,[{invoiceId:'i',amount:'1'},{invoiceId:'i',amount:'1'}])['allocation-1-invoice']);
 const resources:any={arInvoices:{id:'arInvoices',label:'Invoices',fields:[{key:'projectId',ref:'projects'},{key:'clientId',ref:'clients'}]},projects:{id:'projects',label:'Jobs',fields:[]},payments:{id:'payments',label:'Receipts',fields:[]},clients:{id:'clients',label:'Clients',fields:[]}};
 let hidden=false,missingSource=false,ledgerFailure=false;const reads:string[]=[];const filters:any[]=[];
 const row={id:'invoice',projectId:'job',clientId:'forbidden-client',sourceResource:'projects',sourceId:'job',number:'INV-0001'};
 const mocks:any={
  'next/server':{NextResponse:{json:(data:any,opts:any)=>({data,status:opts?.status||200})}},
  '@/lib/auth':{apiAuth:async()=>({orgId:'org-a',role:'OWNER',config:{},org:{baseCurrency:'USD'}})},
  '@/lib/supabase':{recordsClient:async(org:string)=>(assert.equal(org,'org-a'),{from:(table:string)=>{assert.equal(table,'records');const q:any={select:()=>q,eq:(k:string,v:any)=>{filters.push([k,v]);return q;},is:()=>q,or:(v:string)=>{assert.ok(v.includes('sourceResource'));return q;},order:()=>q,limit:async()=>({data:[],count:0,error:null})};return q;}})},
  '@/lib/guard':{readGuard:(_c:any,_r:any,resource:string)=>hidden&&resource==='payments'?{status:403}:null},
  '@/lib/catalog':{canRead:(_role:any,resource:string)=>!(hidden&&resource==='payments')},
  '@/lib/resources':{RESOURCE_MAP:resources,RESOURCES:Object.values(resources)},
  '@/lib/access':{buildScope:async()=>({kind:'scoped'}),scopePortal:()=>null,rowAllowed:()=>true},
  '@/lib/records':{getRecord:async(org:string,resource:string,id:string,scope:any)=>{assert.equal(org,'org-a');assert.equal(scope.kind,'scoped');reads.push(`${resource}:${id}`);if(id==='invoice')return missingSource?null:row;if(id==='job')return {id,number:'PRJ-0001',title:'Job'};if(id==='receipt')return {id,number:'PYM-0001',title:'Receipt'};return null;}},
  '@/lib/fetch':{fetchAll:async()=>[]},
  '@/lib/module-visibility':{resourceFullyEnabled:(_c:any,r:string)=>!(hidden&&r==='payments'),moduleEnabled:()=>false,hrefVisible:()=>true},
  '@/lib/receipt-linked-records':{receiptLinkedRecords:async(org:string,resource:string,id:string)=>{assert.equal(org,'org-a');assert.equal(resource,'arInvoices');assert.equal(id,'invoice');if(ledgerFailure)throw new Error('Ledger unavailable');return [{resource:'payments',id:'receipt'},{resource:'payments',id:'forbidden-receipt'}];}}
 };
 const route=load('src/app/api/[org]/records/[resource]/[id]/related/route.ts',mocks).GET;
 const invoke=()=>route({}, {params:Promise.resolve({org:'company-a',resource:'arInvoices',id:'invoice'})});
 let result=await invoke();assert.equal(result.status,200);assert.equal(result.data.groups.length,2);assert.equal(result.data.groups.find((g:any)=>g.resource==='projects').items.length,1);assert.ok(!JSON.stringify(result.data).includes('forbidden'));assert.ok(filters.filter(([k])=>k==='organization_id').every(([,v])=>v==='org-a'));
 hidden=true;reads.length=0;result=await invoke();assert.equal(result.data.groups.length,1);assert.ok(!reads.some(r=>r.startsWith('payments:')));
 hidden=false;missingSource=true;result=await invoke();assert.equal(result.status,404);
 missingSource=false;ledgerFailure=true;await assert.rejects(invoke,/Ledger unavailable/);
 // Exercise the actual targeted ledger reader across a page boundary and reversal.
 const tables:any={receipt_allocation_batches:[{id:'b1',organization_id:'org-a',receipt_id:'p1',reversed_at:null},{id:'b2',organization_id:'org-a',receipt_id:'p2',reversed_at:'reversed'},{id:'b3',organization_id:'org-b',receipt_id:'p3',reversed_at:null}],receipt_allocation_lines:[...Array.from({length:501},(_,i)=>({id:String(i).padStart(4,'0'),organization_id:'org-a',batch_id:'b1',invoice_id:'i1'})),{id:'9000',organization_id:'org-a',batch_id:'b2',invoice_id:'i1'},{id:'9001',organization_id:'org-b',batch_id:'b3',invoice_id:'i1'}]};
 let pageReads=0;
 const ledger=load('src/lib/receipt-linked-records.ts',{'./supabase':{hasServiceKey:()=>true,supabaseAdmin:()=>({from:(table:string)=>{let rows=[...tables[table]];const q:any={select:()=>q,eq:(k:string,v:any)=>{rows=rows.filter(r=>r[k]===v);return q;},is:(k:string,v:any)=>{rows=rows.filter(r=>r[k]===v);return q;},in:(k:string,values:any[])=>{rows=rows.filter(r=>values.includes(r[k]));return q;},order:()=>q,range:async(a:number,b:number)=>{pageReads++;return {data:rows.slice(a,b+1),error:null};}};return q;}})}}).receiptLinkedRecords;
 assert.equal(JSON.stringify(await ledger('org-a','arInvoices','i1')),JSON.stringify([{resource:'payments',id:'p1'}]));assert.ok(pageReads>=3);
 assert.equal(JSON.stringify(await ledger('org-a','payments','p1')),JSON.stringify([{resource:'arInvoices',id:'i1'}]));
 assert.equal(JSON.stringify(await ledger('org-a','payments','p2')),'[]');
 console.log('PASS actual mocked related handler: job/provenance deduplication, ledger receipt inclusion, inaccessible references omitted, disabled module omitted, tenant filters and scoped resolution, missing source and ledger failure. Receipt validation negative cases PASS.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
