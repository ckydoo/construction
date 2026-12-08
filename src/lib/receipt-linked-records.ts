import {supabaseAdmin,hasServiceKey} from './supabase';
/** Ledger relationship discovery only. Callers MUST authorize each returned record. */
export async function receiptLinkedRecords(orgId:string,resource:string,id:string){
 if(!['arInvoices','payments'].includes(resource))return [];
 if(!hasServiceKey())throw new Error('Receipt links are unavailable.');
 const sb=supabaseAdmin();
 async function all(table:string,columns:string,filter:(q:any)=>any){const rows:any[]=[];for(let start=0;;start+=500){const {data,error}=await filter(sb.from(table).select(columns).eq('organization_id',orgId)).order('id').range(start,start+499);if(error)throw error;rows.push(...(data||[]));if((data||[]).length<500)return rows;}}
 if(resource==='payments'){
  const batches=await all('receipt_allocation_batches','id',q=>q.eq('receipt_id',id).is('reversed_at',null));
  const invoices=new Set<string>();
  for(let i=0;i<batches.length;i+=100){const lines=await all('receipt_allocation_lines','id,invoice_id',q=>q.in('batch_id',batches.slice(i,i+100).map(b=>b.id)));for(const line of lines)invoices.add(line.invoice_id);}
  return [...invoices].map(id=>({resource:'arInvoices',id}));
 }
 const lines=await all('receipt_allocation_lines','id,batch_id',q=>q.eq('invoice_id',id));
 const batchIds=[...new Set(lines.map(l=>l.batch_id))],receipts=new Set<string>();
 for(let i=0;i<batchIds.length;i+=100){const batches=await all('receipt_allocation_batches','id,receipt_id',q=>q.in('id',batchIds.slice(i,i+100)).is('reversed_at',null));for(const batch of batches)receipts.add(batch.receipt_id);}
 return [...receipts].map(id=>({resource:'payments',id}));
}
