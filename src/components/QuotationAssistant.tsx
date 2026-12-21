'use client';
import {useEffect,useRef,useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {apiGet,orgApi} from '@/lib/client';
import {canUseQuotationAI} from '@/lib/ai-quotation';
import type {QuoteDraft} from '@/lib/quote-studio';
import {Button,Card,Icon} from './ui';
import QuoteStudio from './QuoteStudio';
import AIHelp from './AIHelp';
type Result={draft:QuoteDraft;warnings:string[];questions:string[];assumptions:string[]};
export default function QuotationAssistant({org,embedded=false,onBusyChange,onDirtyChange}:{org:string;embedded?:boolean;onBusyChange?:(busy:boolean)=>void;onDirtyChange?:(dirty:boolean)=>void}){
  const {data:meta}=useQuery<any>({queryKey:['meta',org],queryFn:()=>apiGet(orgApi(org,'meta'))});
  const allowed=!!meta&&canUseQuotationAI(meta.role,meta.config)&&meta.billing?.writable!==false&&!meta.billing?.readOnly&&!meta.user?.temporaryPassword;
  const [prompt,setPrompt]=useState(''),[reviewed,setReviewed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<Result|null>(null),[editing,setEditing]=useState(false);
  const locked=useRef(false);
  useEffect(()=>{onDirtyChange?.(!!prompt.trim()||!!result||editing);},[prompt,result,editing,onDirtyChange]);
  async function generate(){
    if(locked.current||prompt.trim().length<20)return;locked.current=true;setBusy(true);onBusyChange?.(true);setError('');setResult(null);setReviewed(false);
    try{
      const response=await fetch(orgApi(org,'ai/quotation'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt,consent:true}),signal:AbortSignal.timeout(75000)});
      const body=await response.json();if(!response.ok)throw new Error(body.error||'AI is unavailable.');setResult(body);
    }catch(e){setError(e instanceof Error&&e.name!=='TimeoutError'?e.message:'The request timed out. No quotation was saved.');}finally{locked.current=false;setBusy(false);onBusyChange?.(false);}
  }
  if(!meta)return <p className="muted">Loading workspace…</p>;
  if(!allowed)return <Card className="p-5">AI quotation drafting is unavailable for your current permissions, account setup or billing status.</Card>;
  if(editing&&result)return <><Card className="mb-4 space-y-3 p-4"><p className="text-sm font-medium">AI draft: verify all quantities, prices and scope. Nothing has been saved yet.</p><details open><summary className="cursor-pointer text-sm font-medium">Things to check before saving</summary><div className="mt-3 space-y-3"><ReviewNotes result={result}/><p className="text-xs muted">These notes are not added to the quotation and are cleared when you leave this page.</p></div></details></Card><QuoteStudio org={org} mode="create" initialDraft={result.draft}/></>;
  return <div className="mx-auto max-w-3xl space-y-5">
    {!embedded&&<div><h1 className="heading flex items-center gap-2"><Icon name="Sparkles" size={24}/>Myla Assistant</h1><p className="mt-2 muted">Describe the job. Review a proposed work breakdown. Finish in the quotation editor.</p></div>}
    <Card className="space-y-4 p-5 sm:p-8">
      <div><label htmlFor="ai-job" className="block text-sm font-semibold">What work are you quoting for?</label><textarea id="ai-job" className="input mt-2 min-h-40" maxLength={6000} value={prompt} disabled={busy} onChange={e=>{setPrompt(e.target.value);setResult(null);}} placeholder="Example: Install two water tanks, connect the pipes and test for leaks. The client will supply the tanks."/><p className="mt-1 text-xs muted">{prompt.trim().length<20?'Add a little detail (at least 20 characters).':`${prompt.length}/6000 characters`}</p></div>
      <AIHelp/>
      <Button variant="primary" className="!h-11 !px-6 !rounded-xl" icon="Sparkles" loading={busy} disabled={prompt.trim().length<20||busy} onClick={generate}>{busy?'Preparing your draft…':'Generate draft'}</Button>{busy&&<p role="status" className="text-xs muted">This may take up to a minute. Nothing is saved yet.</p>}
      {!!error&&<p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    </Card>
    {result&&<Card className="space-y-4 p-5 sm:p-8"><h2 className="text-lg font-semibold">{result.draft.name}</h2>
      <div className="space-y-2">{result.draft.items.map((line,i)=><div key={i} className="rounded border divider p-3"><p className="font-medium">{line.description}</p><p className="text-sm muted">Proposed quantity: {line.qty} {line.unit} · {line.unitPrice>0?`Unit price: ${result.draft.currency} ${line.unitPrice.toFixed(2)}`:'Price needed'}</p></div>)}</div>
      <p className="whitespace-pre-wrap text-sm">{result.draft.scope}</p>
      <ReviewNotes result={result}/>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>I’ve reviewed the draft. I’ll check quantities and prices in the editor.</label>
      <Button variant="primary" disabled={!reviewed} onClick={()=>setEditing(true)}>Review in quotation editor</Button>
    </Card>}
  </div>;
}
/** Review notes stay beside the editor; they are never part of the quotation. */
function ReviewNotes({result}:{result:Result}){
  return <>
    {!!result.questions.length&&<section><h3 className="font-semibold">Missing details</h3><ul className="list-disc pl-5 text-sm">{result.questions.map((q,i)=><li key={i}>{q}</li>)}</ul></section>}
    {!!result.assumptions.length&&<section><h3 className="font-semibold">Check these assumptions</h3><ul className="list-disc pl-5 text-sm">{result.assumptions.map((q,i)=><li key={i}>{q}</li>)}</ul></section>}
    <ul className="list-disc pl-5 text-sm text-amber-800 dark:text-amber-200">{result.warnings.map((w,i)=><li key={i}>{w}</li>)}</ul>
  </>;
}
