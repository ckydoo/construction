'use client';
import {useEffect,useRef,useState} from 'react';
import Link from '@/components/AppLink';
import {type CompanyAction} from '@/lib/company-controls-policy';

type Company={id:string;slug:string;name:string;state:'active'|'deactivated'|'deleting'};
export default function CompanyControls({org,embedded=false}:{org:string;embedded?:boolean}){
 const [company,setCompany]=useState<Company|null>(null),[error,setError]=useState(''),[message,setMessage]=useState('');
 const [busy,setBusy]=useState(false),[confirmation,setConfirmation]=useState(''),[choice,setChoice]=useState<CompanyAction|null>(null),[deleted,setDeleted]=useState(false);
 const alertRef=useRef<HTMLDivElement>(null);const inputRef=useRef<HTMLInputElement>(null);
 const endpoint=`/api/company/${encodeURIComponent(org)}`;
 async function load(){
  try{const response=await fetch(endpoint,{cache:'no-store'});const body=await response.json();if(!response.ok)throw new Error(body.error);setCompany(body);}
  catch(e:any){setError(e.message||'Company controls could not load.');}
 }
 useEffect(()=>{void load();},[org]); // eslint-disable-line react-hooks/exhaustive-deps
 useEffect(()=>{if(error)alertRef.current?.focus();},[error]);
 useEffect(()=>{if(choice)inputRef.current?.focus();},[choice]);
 async function act(event:React.FormEvent){
  event.preventDefault();if(!choice||busy)return;
  if(confirmation!==org){setError('Type the exact company identifier to confirm.');return;}
  setBusy(true);setError('');setMessage('');
  try{
   for(;;){
    const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:choice,confirmation})});
    const body=await response.json();if(!response.ok)throw new Error(body.error||'The action did not complete.');
    if(body.pending){setCompany(current=>current?{...current,state:'deleting'}:current);setMessage('Removing uploaded files. Keep this page open. If interrupted, retry deletion here.');continue;}
    if(body.deleted){setDeleted(true);setCompany(null);setMessage('Company deleted. Shared user accounts and other companies were not deleted.');}
    else{setCompany(body);setMessage(choice==='reactivate'?'Company reactivated.':'Company deactivated. Data is retained; subscription billing is not cancelled.');if(embedded&&choice==='deactivate')window.location.assign(`/company/${encodeURIComponent(org)}`);}
    setChoice(null);setConfirmation('');break;
   }
  }catch(e:any){setError(e.message||'The action did not complete.');await load();}
  finally{setBusy(false);}
 }
 async function exportData(){
  if(busy)return;setBusy(true);setError('');setMessage('Preparing company records and files…');
  try{
   const response=await fetch(`${endpoint}?export=1`,{cache:'no-store'});
   if(!response.ok){const body=await response.json();throw new Error(body.error);}
   if(!response.body)throw new Error('Download unavailable.');
   const reader=response.body.getReader();const parts:ArrayBuffer[]=[];let tail='';let bytes=0;const decoder=new TextDecoder();
   try{for(;;){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;
    if(bytes>512*1024*1024)throw new Error('This export exceeds the 512 MB browser limit. Contact support for a managed export; no partial download has been saved.');
    parts.push(value.slice().buffer);tail=(tail+decoder.decode(value,{stream:true})).slice(-2048);
   }}catch(e){await reader.cancel();throw e;}
   tail+=decoder.decode();const last=tail.trimEnd().split('\n').at(-1)||'';
   if(JSON.parse(last).type!=='complete')throw new Error('Export incomplete. Nothing has been saved. Please retry.');
   const url=URL.createObjectURL(new Blob(parts,{type:'application/x-ndjson'}));const link=document.createElement('a');link.href=url;link.download=`${org}-company-export.ndjson`;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
   setMessage('Complete export downloaded. Store it securely: it contains company records and uploaded file contents.');
  }catch(e:any){setError(e.message||'Export failed. No complete download was saved.');}
  finally{setBusy(false);}
 }
 const Container=embedded?'section':'main';
 return <Container className={embedded?"space-y-5":"mx-auto max-w-3xl space-y-6 px-4 py-8"}>
  <div>{!embedded&&<Link className="text-sm underline" href="/">MYLA home</Link>}{embedded?<h2 className="text-lg font-semibold">Company controls</h2>:<h1 className="heading mt-4">Company controls</h1>}<p className="mt-2 muted">Only this company’s Owners and Admins can export data or change its lifecycle.</p></div>
  {error&&<div ref={alertRef} tabIndex={-1} role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-red-900">{error}</div>}
  {message&&<p role="status" className="rounded-lg border divider p-4">{message}</p>}
  {!company&&!error&&!deleted&&<p>Loading company…</p>}
  {!company&&error&&<button className="btn-outline min-h-11 px-4" disabled={busy} onClick={()=>{setError('');void load();}}>Retry</button>}
  {company&&<>
   <section className="rounded-xl border divider bg-white p-5 dark:bg-ink-900"><h2 className="text-lg font-semibold">{company.name}</h2><p className="mt-2">Status: <strong>{company.state}</strong></p><p className="mt-2 text-sm muted">Company identifier: <code>{company.slug}</code></p>{!embedded&&company.state==='active'&&<Link className="mt-3 inline-block underline" href={`/${encodeURIComponent(org)}/settings`}>Back to Settings</Link>}</section>
   <section className="space-y-3 rounded-xl border divider p-5"><h2 className="text-lg font-semibold">Export company data</h2><p className="text-sm muted">Download business registers (including soft-deleted records), comments, document metadata, receipt allocations, wallets, support tickets and uploaded files. Files are embedded as base64 in a newline-delimited JSON bundle. Authentication accounts, invitation tokens, platform settings and payment credentials are excluded. This is not a database restore file.</p><p className="text-sm">Deactivate first to pause business changes. Reactivate after exporting if you wish to continue using the company. Browser exports are limited to 512 MB.</p><button className="btn-outline min-h-11 px-4" disabled={busy||company.state!=='deactivated'} onClick={exportData}>Download company export</button></section>
   <section className="space-y-3 rounded-xl border divider p-5"><h2 className="text-lg font-semibold">{company.state==='active'?'Deactivate company':'Reactivate company'}</h2><p className="text-sm muted">Deactivation blocks everyday company access and business changes while keeping your data. Owners and Admins retain this controls page. It does not cancel subscription billing.</p><button className="btn-outline min-h-11 px-4" disabled={busy||company.state==='deleting'} onClick={()=>{setConfirmation('');setChoice(company.state==='active'?'deactivate':'reactivate');setError('');}}>{company.state==='active'?'Deactivate company':'Reactivate company'}</button></section>
   <section className="space-y-3 rounded-xl border border-red-300 p-5"><h2 className="text-lg font-semibold text-red-700">Permanently delete company</h2><p className="text-sm">Download and check your export first. Deletion removes this company’s files and business data. It cannot be undone. Shared login accounts and other companies remain. Active subscriptions or settled billing history require support review.</p><p className="text-sm">If file cleanup starts and a later step fails, the company remains locked in “deleting”. Already removed files cannot be recovered; retry to finish. Do not start until your export is safe.</p><button className="btn-outline min-h-11 px-4" disabled={busy||company.state==='active'} onClick={()=>{setConfirmation('');setChoice('delete');setError('');}}>{company.state==='deleting'?'Retry company deletion':'Delete company permanently'}</button></section>
   {choice&&<form onSubmit={act} className="space-y-4 rounded-xl border border-amber-400 p-5" aria-label="Confirm company action"><h2 className="font-semibold">Confirm: {choice} company</h2><label className="block text-sm" htmlFor="company-confirmation">Type <strong>{org}</strong> exactly to confirm this action for {company.name}.</label><input ref={inputRef} id="company-confirmation" className="input w-full" value={confirmation} disabled={busy} autoComplete="off" onChange={event=>setConfirmation(event.target.value)}/><div className="flex flex-wrap gap-3"><button type="submit" className="btn-outline min-h-11 px-4" disabled={busy||confirmation!==org}>{busy?'Working…':`Confirm ${choice}`}</button><button type="button" className="btn-outline min-h-11 px-4" disabled={busy} onClick={()=>setChoice(null)}>Cancel</button></div></form>}
  </>}
 </Container>;
}
