import {blankQuoteDraft,quoteDraftFromRow,toRecordPayload} from '../src/lib/quote-studio';
import assert from 'node:assert/strict';
import {billOutstanding,payableSummary} from '../src/lib/payables';
import {defaultCurrencyConfig} from '../src/lib/currency';
import {computeJobProfitability,profitabilityCostBreakdown} from '../src/lib/profitability';
import {recordInvariantErrors} from '../src/lib/record-invariants';
import {documentIntro,documentPaymentTerms} from '../src/lib/document-wording';
import {mylaFinancialSummaryUnavailable,builtInMylaPlan} from '../src/lib/ask-myla';
const cfg=defaultCurrencyConfig('USD');
for(const status of ['DRAFT','VOID','UNKNOWN','PAID'])assert.equal(billOutstanding({status,total:250}),0);
assert.equal(billOutstanding({status:'ISSUED',total:250}),250);
assert.equal(billOutstanding({status:'PARTIALLY_PAID',total:250,amountPaid:100}),150);
assert.equal(billOutstanding({status:'OVERDUE',total:250,amountPaid:100}),150);
assert.equal(billOutstanding({status:'ISSUED',total:250,amountPaid:300}),0);
assert.deepEqual(payableSummary([{status:'DRAFT',total:250,currency:'USD'}],cfg),{outstanding:0,draftTotal:250});
assert.ok(recordInvariantErrors('apBills',{status:'DRAFT',total:250}).supplierName);
assert.deepEqual(recordInvariantErrors('apBills',{status:'DRAFT',total:250,supplierName:'QA supplier'}),{});
assert.ok(recordInvariantErrors('apBills',{status:'PAID',total:250,amountPaid:100,supplierName:'QA'}).amountPaid);
const project={id:'qa',name:'QA TEST roof repair',status:'PLANNING',currency:'USD',contractValue:471.50,progress:0};
for(const status of ['DRAFT','SUBMITTED','APPROVED','POSTED']){
 const job=computeJobProfitability({org:'fixture',project,cfg,timesheets:[{status,labourCost:80}],apBills:[{status:'DRAFT',total:250}],arInvoices:[{status:'ISSUED',total:471.50,amountPaid:100}]});
 assert.equal(job.actualCost,status==='POSTED'?80:0);
 assert.equal(profitabilityCostBreakdown([job]).reduce((n,c)=>n+c.value,0),job.actualCost);
}
assert.match(documentIntro('estimates','DRAFT','Formally submitted'),/not been submitted/);
assert.equal(documentIntro('estimates','SUBMITTED','Formally submitted'),'Formally submitted');
assert.doesNotMatch(documentPaymentTerms('estimates','', ''),/date shown above/);
assert.match(documentPaymentTerms('arInvoices','2026-12-13',''),/due date shown above/);
assert.ok(mylaFinancialSummaryUnavailable('For the QA TEST Mutare roof repair job, what is invoiced, paid, outstanding and actual cost?'));
assert.equal(mylaFinancialSummaryUnavailable('Which invoices are overdue?'),null);
assert.ok(builtInMylaPlan('Which invoices are overdue?'));
console.log('PASS: disposable in-memory fixtures — payable status/balance boundaries, supplier validation, posted-only labour/chart reconciliation, document wording, financial-summary limitation and preset preservation. No network/database writes.');

// Seven categories must reconcile rather than silently dropping the seventh.
const categories=Array.from({length:7},(_,i)=>({label:`Category ${i}`,value:i+1}));
assert.equal(profitabilityCostBreakdown([{categories} as any]).reduce((n,c)=>n+c.value,0),28);
assert.ok(recordInvariantErrors('estimates',{submittedDate:'2026-11-18',validUntil:'2026-11-17'}).validUntil);
assert.ok(recordInvariantErrors('estimates',{validUntil:'2026-02-30'}).validUntil);
assert.deepEqual(recordInvariantErrors('estimates',{submittedDate:'2026-11-18',validUntil:'2026-12-18'}),{});

// New quotations now start dated; a cleared date must still be stored as null.
const draft={...blankQuoteDraft(),submittedDate:'',validUntil:''};
assert.equal(toRecordPayload(draft).submittedDate,null);
draft.submittedDate='2026-11-18';draft.validUntil='2026-12-18';
const saved=toRecordPayload(draft);
assert.equal(quoteDraftFromRow(saved).validUntil,'2026-12-18');
assert.equal(quoteDraftFromRow(saved).submittedDate,'2026-11-18');
console.log('PASS: quotation date/validity round-trip, invalid date rejection and seven-category reconciliation.');
