import {cents} from './receipt-allocation';
export function receiptFormErrors(r:Record<string,any>,lines:{invoiceId:string;amount:string}[]){
 const errors:Record<string,string>={};
 if(!String(r.name||'').trim()||String(r.name).trim().length>200)errors.name='Enter a receipt description (up to 200 characters).';
 if(!r.clientId)errors.clientId='Select a client.';
 const date=String(r.paymentDate||'');const d=new Date(`${date}T00:00:00Z`);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(d.valueOf())||d.toISOString().slice(0,10)!==date)errors.paymentDate='Enter a valid receipt date.';
 const amount=(v:any)=>{try{const n=cents(String(v));return n>0n&&n<=BigInt(Number.MAX_SAFE_INTEGER)?n:null;}catch{return null;}};
 const total=amount(r.amount);if(total===null)errors.amount='Enter an amount greater than zero with at most two decimal places.';
 if(!/^[A-Z]{3}$/.test(String(r.currency||'').trim().toUpperCase()))errors.currency='Select a currency.';
 if(!['Bank transfer','RTGS','Mobile money','Cash','Cheque','Card','Offset'].includes(r.method))errors.method='Select a payment method.';
 let assigned=0n;const seen=new Set<string>();
 lines.forEach((l,i)=>{if(!l.invoiceId)errors[`allocation-${i}-invoice`]='Select an invoice.';else if(seen.has(l.invoiceId))errors[`allocation-${i}-invoice`]='This invoice is already selected.';seen.add(l.invoiceId);const n=amount(l.amount);if(n===null)errors[`allocation-${i}-amount`]='Enter a positive invoice allocation with at most two decimal places.';else assigned+=n;});
 if(total!==null&&assigned>total)errors.allocations='The amounts for the invoices add up to more than the amount received.';
 if(lines.length>100)errors.allocations='Use no more than 100 invoice allocations.';
 return errors;
}
