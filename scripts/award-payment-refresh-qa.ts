import assert from 'node:assert/strict';
import {QueryClient,QueryObserver} from '@tanstack/react-query';
import {quoteAwardErrors,quoteAwardScope} from '../src/lib/quote-award';
import {refreshReceiptViews} from '../src/lib/refresh-receipt-views';
import {readFileSync} from 'node:fs';
async function main(){
 const source={id:'q1',number:'EST-0001',status:'DRAFT',submittedDate:'2026-11-18',submissionReviewed:true,clientId:'c1',scope:'Repair workshop'};
 const acceptance={confirmed:true,method:'VERBAL',acceptedBy:'Client representative'};
 assert.deepEqual(quoteAwardErrors(source,acceptance),{});
 assert.deepEqual(quoteAwardErrors({...source,status:'SUBMITTED'},{...acceptance,method:'WRITTEN'}),{});
 for(const status of ['LOST','ARCHIVED','AWARDED'])assert.ok(quoteAwardErrors({...source,status},acceptance).status);
 for(const submittedDate of ['', '2026-02-30','not-a-date'])assert.ok(quoteAwardErrors({...source,submittedDate},acceptance).submittedDate);
 assert.ok(quoteAwardErrors({...source,submissionReviewed:false},acceptance).submissionReviewed);
 assert.ok(quoteAwardErrors({...source,clientId:null},acceptance).clientId);
 for(const a of [null,{}, {...acceptance,confirmed:false},{...acceptance,method:'OTHER'},{...acceptance,acceptedBy:'  '}])assert.ok(Object.keys(quoteAwardErrors(source,a)).length);
 const scope=quoteAwardScope(source,acceptance,'Owner','u1','2026-11-18T12:00:00Z');
 for(const text of ['Repair workshop','Verbal','Client representative','Owner (u1)','2026-11-18T12:00:00Z','EST-0001'])assert.ok(scope.includes(text));
 const qc=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
 let paid=0;const observers:QueryObserver<any>[]=[];const unsub:(()=>void)[]=[];
 for(const key of ['records','record','related','convert','receipt-allocations','profitability','overview']){
  const observer=new QueryObserver<any>(qc,{queryKey:[key,'company-a'],queryFn:async()=>({amountPaid:paid,status:paid===646.6?'PAID':paid?'PARTIALLY_PAID':'ISSUED'}),staleTime:Infinity});
  observers.push(observer);unsub.push(observer.subscribe(()=>{}));await observer.refetch();
 }
 qc.setQueryData(['record','company-b'],{status:'ISSUED'});
 for(const amount of [200,646.6,0]){paid=amount;await refreshReceiptViews(qc,'company-a');for(const observer of observers)assert.equal(observer.getCurrentResult().data.amountPaid,amount);}
 assert.deepEqual(qc.getQueryData(['record','company-b']),{status:'ISSUED'});
 unsub.forEach(fn=>fn());qc.clear();
 const route=readFileSync('src/app/api/[org]/records/[resource]/[id]/convert/route.ts','utf8');
 const post=route.slice(route.indexOf('export async function POST'));
 assert.ok(post.indexOf('quoteAwardErrors(src,body.acceptance)')<post.indexOf('await createRecord('));
 assert.ok(post.includes('payload.scope=quoteAwardScope('));
 const form=readFileSync('src/components/ReceiptAllocationForm.tsx','utf8');assert.ok(form.includes('await refreshReceiptViews(qc,org)'));
 const detail=readFileSync('src/components/RecordDetail.tsx','utf8');assert.ok(detail.includes('?v=${dataUpdatedAt}'));
 console.log('PASS award policy and persisted scope composition; active React Query observers refresh partial/full/reversed amounts with tenant isolation. API/UI integration checked by source assertions, not live workflows.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
