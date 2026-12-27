'use client';
import { useState,useRef,useEffect,useId } from 'react';
import { receiptFormErrors } from '@/lib/receipt-form-validation';
import { refreshReceiptViews } from '@/lib/refresh-receipt-views';
import { amountForInvoice,cents,decimal } from '@/lib/receipt-allocation';
import { useQueryClient } from '@tanstack/react-query';
import { Button,Drawer,Field } from './ui';
import SearchSelect from './SearchSelect';
import { apiSend,orgApi } from '@/lib/client';
import { useToast } from './Providers';
import { userMessage } from '@/lib/user-message';
import { CURRENCY_CODES } from '@/lib/currency';
import { receiptRequestKey,clearReceiptRequest } from '@/lib/receipt-request';

type Line={key:string;invoiceId:string;amount:string;/** What the invoice still needs. Kept until the person types an amount for it. */owed?:string};
export default function ReceiptAllocationForm({org,open,onClose,initialInvoice}:{org:string;open:boolean;onClose:()=>void;initialInvoice?:any}){
 const qc=useQueryClient(),toast=useToast();
 const [r,setR]=useState({name:'',clientId:'',projectId:'',paymentDate:'',amount:'',currency:'',method:'',reference:''});
 const [lines,setLines]=useState<Line[]>([]);const [busy,setBusy]=useState(false);
 const [errors,setErrors]=useState<Record<string,string>>({});
 const [failure,setFailure]=useState('');
 const root=useRef<HTMLDivElement>(null),alert=useRef<HTMLDivElement>(null);
 const prefix=useId();
 useEffect(()=>{if(open){setErrors({});setFailure('');setR(v=>({...v,paymentDate:'',method:'',reference:''}));}},[open]);
 useEffect(()=>{root.current?.querySelectorAll<HTMLElement>('[data-receipt-field]').forEach(wrapper=>{const key=wrapper.dataset.receiptField!;const control=wrapper.querySelector<HTMLElement>('input,select,button');if(control){control.setAttribute('aria-label',wrapper.querySelector('label')?.textContent?.replace('*','').trim()||key);control.setAttribute('aria-invalid',String(!!errors[key]));if(errors[key])control.setAttribute('aria-describedby',`${prefix}-${key}`);else control.removeAttribute('aria-describedby');}});},[errors,prefix,lines.length,open]);
 function reject(next:Record<string,string>,message='Please correct the highlighted payment details.'){setErrors(next);setFailure(message);requestAnimationFrame(()=>{const key=Object.keys(next)[0];const wrapper=Array.from(root.current?.querySelectorAll<HTMLElement>('[data-receipt-field]')||[]).find(el=>el.dataset.receiptField===key);const control=wrapper?.querySelector<HTMLElement>('input,select,button');(control||alert.current)?.focus();});}
 const requestId=useRef<string|null>(null);const inFlight=useRef(false);
 useEffect(()=>{
  if(!open||!initialInvoice?.id)return;
  let remaining='';try{const balance=cents(String(initialInvoice.total))-cents(String(initialInvoice.amountPaid||0));if(balance>0n)remaining=decimal(balance);}catch{}
  setR(v=>({...v,name:`Receipt for ${initialInvoice.number||'invoice'}`,clientId:String(initialInvoice.clientId||''),projectId:String(initialInvoice.projectId||''),currency:String(initialInvoice.currency||''),amount:remaining}));
  setLines([{key:'invoice-source',invoiceId:String(initialInvoice.id),amount:remaining,owed:remaining}]);requestId.current=null;
 },[open,initialInvoice?.id]);

 const editReceipt=(key:string,value:string)=>{requestId.current=null;setR(v=>({...v,[key]:value}));
  // A part payment goes to the one invoice it was opened from, so the amount is typed once.
  if(key==='amount')setLines(v=>v.length===1&&v[0].owed!==undefined?[{...v[0],amount:amountForInvoice(value,v[0].owed)}]:v);};
 const editLine=(key:string,field:'invoiceId'|'amount',value:string)=>{requestId.current=null;setLines(v=>v.map(x=>x.key===key?{...x,[field]:value,owed:undefined}:x));};
 const close=()=>{if(!busy)onClose();};
 async function submit(){
  if(inFlight.current)return;
  const invalid=receiptFormErrors(r,lines);
  if(Object.keys(invalid).length){reject(invalid);return;}
  setErrors({});setFailure('');
  inFlight.current=true;setBusy(true);
  try{
   const payload={receipt:r,allocations:lines.map(({invoiceId,amount})=>({invoiceId,amount}))};
   const key=await receiptRequestKey(org,'create',payload,requestId.current);requestId.current=key.requestId;
   const result:any=await apiSend(orgApi(org,'receipts'),'POST',{requestId:key.requestId,...payload});
   await refreshReceiptViews(qc,org);
   clearReceiptRequest(key.storageKey);
   toast.push({tone:'success',title:'Receipt recorded',description:result.result?.number||'Payment and invoice amounts saved.'});
   requestId.current=null;setR({name:'',clientId:'',projectId:'',paymentDate:'',amount:'',currency:'',method:'',reference:''});setLines([]);onClose();
  }catch(e:any){const details=e?.details&&typeof e.details==='object'?Object.fromEntries(Object.entries(e.details).filter((entry):entry is [string,string]=>typeof entry[1]==='string')):{};reject(details,userMessage(e,'No confirmation received. Retry without changing the fields to safely use the same request key.'));}
  finally{inFlight.current=false;setBusy(false);}
 }
 return <Drawer open={open} onClose={close} title="Record payment" subtitle="Record money you have already received; this does not move money. Any amount not matched to an invoice stays as credit for the client." footer={<div className="flex justify-end gap-2"><Button onClick={close} disabled={busy}>Cancel</Button><Button variant="primary" loading={busy} onClick={submit}>Record payment</Button></div>}>
  <div ref={root} className="grid gap-4 p-4 sm:grid-cols-2">
   {failure&&<div ref={alert} tabIndex={-1} role="alert" className="sm:col-span-2 rounded-md border border-red-300 p-3 text-sm text-red-700"><p>{failure}</p>{Object.entries(errors).map(([key,message])=><p id={`${prefix}-${key}`} key={key}>{message}</p>)}</div>}
   <div data-receipt-field="name"><Field label="Receipt description" required><input className="input" value={r.name} onChange={e=>editReceipt('name',e.target.value)}/></Field></div>
   <div data-receipt-field="clientId"><Field label="Client" required><SearchSelect org={org} resource="clients" value={r.clientId} onChange={v=>editReceipt('clientId',v)} label="Client"/></Field></div>
   <Field label="Job (optional)"><SearchSelect org={org} resource="projects" value={r.projectId} onChange={v=>editReceipt('projectId',v)} label="Job"/></Field>
   <div data-receipt-field="paymentDate"><Field label="Receipt date" required><input type="date" className="input" value={r.paymentDate} onChange={e=>editReceipt('paymentDate',e.target.value)}/></Field></div>
   <div data-receipt-field="amount"><Field label="Amount received" required><input type="text" inputMode="decimal" className="input" value={r.amount} onChange={e=>editReceipt('amount',e.target.value)} placeholder="0.00"/></Field></div>
   <div data-receipt-field="currency"><Field label="Currency" required><select className="select" value={r.currency} onChange={e=>editReceipt('currency',e.target.value)}><option value="">Select currency</option>{CURRENCY_CODES.map(c=><option key={c} value={c}>{c}</option>)}</select></Field></div>
   <div data-receipt-field="method"><Field label="Method" required><select className="select" value={r.method} onChange={e=>editReceipt('method',e.target.value)}><option value="">Select method</option>{['Bank transfer','RTGS','Mobile money','Cash','Cheque','Card','Offset'].map(m=><option key={m}>{m}</option>)}</select></Field></div>
   <Field label="Reference"><input className="input" value={r.reference} onChange={e=>editReceipt('reference',e.target.value)}/></Field>
   <section className="space-y-3 sm:col-span-2"><h3 className="text-sm font-semibold">Which invoices does this payment cover?</h3><p className="caption">Choose an invoice and the amount paid towards it. Leave this empty to save the money as client credit.</p>
    {lines.map((l,i)=><div className="grid gap-2 rounded border divider p-3 sm:grid-cols-2" key={l.key}><div data-receipt-field={`allocation-${i}-invoice`}><Field label={`Invoice ${i+1}`} required><SearchSelect org={org} resource="arInvoices" value={l.invoiceId} onChange={v=>editLine(l.key,'invoiceId',v)} label={`Invoice ${i+1}`} query={`issued=1${r.clientId?`&clientId=${encodeURIComponent(r.clientId)}`:''}${r.currency?`&currency=${encodeURIComponent(r.currency)}`:''}`}/></Field></div><div data-receipt-field={`allocation-${i}-amount`}><Field label="Amount for this invoice" required><input className="input" type="text" inputMode="decimal" value={l.amount} onChange={e=>editLine(l.key,'amount',e.target.value)}/></Field></div><button type="button" className="text-left text-xs text-red-600" onClick={()=>{requestId.current=null;setLines(v=>v.filter(x=>x.key!==l.key));}}>Remove invoice</button></div>)}
    <Button size="sm" icon="Plus" onClick={()=>{requestId.current=null;setLines(v=>[...v,{key:crypto.randomUUID(),invoiceId:'',amount:''}]);}}>Add invoice</Button>
   </section>
  </div>
 </Drawer>;
}
