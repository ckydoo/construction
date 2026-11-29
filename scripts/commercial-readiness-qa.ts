import assert from 'node:assert/strict';
import { recordInvariantErrors as errors } from '../src/lib/record-invariants';
import { pipelineRows as scopedPipelineRows, moneyByCurrency } from '../src/lib/commercial-summary';
import { defaultCurrencyConfig } from '../src/lib/currency';
import { quoteDraftFromRow, toRecordPayload, validateQuoteDraft } from '../src/lib/quote-studio';
import { readFileSync } from 'node:fs';
const pipelineRows = (leads:any[], quotes:any[]) => scopedPipelineRows(leads, quotes, defaultCurrencyConfig('USD'));
const draft = {id:'quote',leadId:'lead',name:'QA roof',status:'DRAFT',total:200,scope:'Roof repair',items:[]};
assert.deepEqual(errors('estimates',draft),{});
for(const status of ['SUBMITTED','AWARDED']) {
  const invalid = {...draft,status};
  assert.ok(errors('estimates',invalid,'DRAFT').submittedDate);
  assert.ok(errors('estimates',invalid).validUntil);
  assert.ok(errors('estimates',invalid).submissionReviewed);
  const valid = {...invalid,submittedDate:'2026-11-29',validUntil:'2026-12-13',submissionReviewed:true};
  assert.deepEqual(errors('estimates',valid),{});
  assert.deepEqual(errors('estimates',JSON.parse(JSON.stringify(valid)),status),{});
  assert.ok(errors('estimates',{...valid,submittedDate:''},status).submittedDate);
  assert.ok(errors('estimates',{...valid,validUntil:'2026-11-28'}).validUntil);
  assert.ok(errors('estimates',{...valid,submittedDate:'2026-02-30'}).submittedDate);
  assert.ok(errors('estimates',{...valid,noExpiry:true}).validUntil);
  assert.deepEqual(errors('estimates',{...valid,validUntil:null,noExpiry:true}),{});
  assert.ok(errors('estimates',{...valid,scope:''}).scope);
  assert.ok(errors('estimates',{...valid,total:-1}).total);
  const reloaded=quoteDraftFromRow({...valid,noExpiry:true,validUntil:null});
  assert.equal(toRecordPayload(reloaded).noExpiry,true);
  assert.equal(toRecordPayload(reloaded).submissionReviewed,true);
  assert.ok(validateQuoteDraft(quoteDraftFromRow(invalid)).submittedDate);
}
const leads=[{id:'lead',status:'OPEN',value:200}];
const separate={id:'other',status:'DRAFT',total:115};
let p=pipelineRows(leads,[{...draft,pipelineBase:200},separate]);
assert.equal(p.leads.length,0);assert.equal(p.quotes.reduce((s,r)=>s+r.total,0),315);
for(const status of ['SUBMITTED','AWARDED','LOST','ARCHIVED']) {
 p=pipelineRows(leads,[{...draft,status,pipelineBase:200},separate]);
 assert.equal(p.leads.length,0);assert.equal(p.quotes.length,status==='SUBMITTED'?2:1);
}
p=pipelineRows(leads,[]);assert.equal(p.leads.length,1);
p=pipelineRows(leads,[{...draft,pipelineBase:200},{...draft,id:'revision',total:220,pipelineBase:220}]);assert.equal(p.quotes.length,1);assert.equal(p.quotes[0].total,220);
const money=moneyByCurrency([{status:'PARTIALLY_PAID',total:471.5,amountPaid:100,currency:'USD'},{status:'DRAFT',total:999}], [{status:'DRAFT',total:250}], defaultCurrencyConfig('USD'));
assert.equal(money.billed[0].amount,471.5);assert.equal(money.receivables[0].amount,371.5);assert.equal(money.payables.length,0);
for(const path of ['src/app/api/[org]/pdf/[resource]/[id]/route.ts','src/app/preview/[org]/[resource]/[id]/page.tsx'])assert.ok(readFileSync(path,'utf8').includes('recordInvariantErrors(resource, row)'));
console.log('PASS: quotation invariants, serialization/reload model, direct-update validation, document guard wiring, pipeline stages and separated currency totals. Not live API/database/browser or PDF-byte tests.');
// Conversion provenance also deduplicates when the editable lead field is absent.
p=pipelineRows(leads,[{id:'provenance',sourceResource:'leads',sourceId:'lead',status:'SUBMITTED',total:200}]);
assert.equal(p.leads.length,0);
const cfg=defaultCurrencyConfig('USD');
p=scopedPipelineRows(leads,[{id:'usd',leadId:'lead',status:'DRAFT',currency:'USD',total:200},{id:'zwg',leadId:'lead',status:'DRAFT',currency:'ZWG',total:3900}],cfg);
assert.equal(p.quotes.length,1);assert.equal(p.quotes[0].id,'usd');
const multi=moneyByCurrency([{status:'ISSUED',currency:'ZWG',total:2600,amountPaid:520},{status:'VOID',currency:'USD',total:999}], [{status:'PARTIALLY_PAID',currency:'USD',total:250,amountPaid:100},{status:'VOID',total:900},{status:'PAID',currency:'USD',total:500,amountPaid:500}],cfg);
assert.equal(multi.billed[0].baseAmount,100);assert.equal(multi.receivables[0].baseAmount,80);assert.equal(multi.payables[0].amount,150);
console.log('PASS: conversion provenance, FX-normalised linked alternatives, void exclusions and settled/partial supplier balances.');
