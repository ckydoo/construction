'use client';
import {useEffect,useRef,useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {apiGet,orgApi, PAGE_META } from '@/lib/client';
import {canUseQuotationAI} from '@/lib/ai-quotation';
import {money,num} from '@/lib/format';
import type {QuoteDraft} from '@/lib/quote-studio';
import {Badge,Button,Card} from './ui';
import QuoteStudio from './QuoteStudio';
import AIHelp from './AIHelp';
import MylaProblem,{askServer,problemFrom,type Problem} from './MylaProblem';
/** `unmeasured` holds the lines whose quantity of 1 is only a placeholder. */
type Result={draft:QuoteDraft;warnings:string[];questions:string[];assumptions:string[];unmeasured:number[]};
const MIN=20;
export default function QuotationAssistant({org}:{org:string}){
  const {data:meta}=useQuery<any>({queryKey:['meta',org],queryFn:()=>apiGet(orgApi(org,PAGE_META))});
  const allowed=!!meta&&canUseQuotationAI(meta.role,meta.config)&&meta.billing?.writable!==false&&!meta.billing?.readOnly&&!meta.user?.temporaryPassword;
  const [prompt,setPrompt]=useState(''),[busy,setBusy]=useState(false),[problem,setProblem]=useState<Problem|null>(null),[result,setResult]=useState<Result|null>(null),[editing,setEditing]=useState(false);
  const locked=useRef(false),stop=useRef<AbortController|null>(null),top=useRef<HTMLDivElement>(null);
  // Each step replaces the last one, so start it from its top.
  useEffect(()=>{if(result)top.current?.scrollIntoView({block:'start'});},[result,editing]);
  async function generate(){
    if(locked.current||prompt.trim().length<MIN)return;locked.current=true;setBusy(true);setProblem(null);setResult(null);
    const control=stop.current=new AbortController();
    try{setResult(await askServer(orgApi(org,'ai/quotation'),{prompt,consent:true},75000,control.signal));}
    catch(e){if(!control.signal.aborted)setProblem(problemFrom(e,'The request timed out. No quotation was saved. Please try again.'));}
    finally{locked.current=false;setBusy(false);}
  }
  if(!meta)return <p className="muted">Loading workspace…</p>;
  if(!allowed)return <Card className="max-w-[820px] p-5">AI quotation drafting is unavailable for your current permissions, account setup or billing status.</Card>;
  if(editing&&result)return <div ref={top} className="scroll-mt-24"><Card className="mb-4 p-4 sm:p-5"><details open><summary className="cursor-pointer text-[17px] font-semibold text-ink-900 dark:text-white">Review before issuing</summary><div className="mt-3 space-y-4"><ReviewNotes result={result}/><p className="text-sm muted">Nothing is saved yet. These notes are not part of the quotation and are cleared when you leave this page.</p></div></details></Card><QuoteStudio org={org} mode="create" initialDraft={result.draft}/></div>;
  if(result)return <div ref={top} className="scroll-mt-24 space-y-5">
    <Card className="flex flex-wrap items-center gap-x-5 gap-y-1 px-4 py-3 sm:px-5"><p className="line-clamp-3 min-w-0 flex-1 basis-[260px] text-[15px] muted">{prompt}</p><button type="button" onClick={()=>setResult(null)} className="min-h-11 text-[15px] font-semibold text-brand-800 hover:underline dark:text-brand-300">Edit description</button></Card>
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
      <Card><section aria-label="Quotation draft">
        <div className="px-4 pb-3 pt-4 sm:px-5 sm:pt-5"><h2 className="break-words text-lg font-semibold leading-snug tracking-tight text-ink-900 dark:text-white sm:text-xl">{result.draft.name}</h2><p className="mt-1 text-[15px] muted">Draft, not saved</p></div>
        <table className="w-full table-fixed text-[15px]"><thead className="text-sm muted"><tr><th scope="col" className="w-[46%] pb-1 pl-4 pr-2 text-left font-medium sm:w-[52%] sm:pl-5">Description</th><th scope="col" className="pb-1 pr-2 text-right font-medium">Quantity</th><th scope="col" className="w-[30%] pb-1 pr-4 text-right font-medium sm:pr-5">Unit price</th></tr></thead>
          <tbody>{result.draft.items.map((line,i)=><tr key={i} className="align-top"><th scope="row" className="break-words py-2.5 pl-4 pr-2 text-left font-semibold sm:pl-5">{line.description}</th><td className="break-words py-2.5 pr-2 text-right tabular-nums">{result.unmeasured?.includes(i)?<Badge tone="amber">Required</Badge>:`${num(line.qty,2)} ${line.unit||''}`}</td><td className="py-2.5 pr-4 text-right font-semibold tabular-nums sm:pr-5">{line.unitPrice>0?money(line.unitPrice,result.draft.currency):<Badge tone="amber">Required</Badge>}</td></tr>)}</tbody></table>
        {result.draft.scope&&<details className="px-4 pt-3 text-[15px] sm:px-5"><summary className="min-h-10 cursor-pointer font-semibold">Scope of work</summary><p className="whitespace-pre-wrap pb-2">{result.draft.scope}</p></details>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pb-5 pt-3 sm:px-5"><Button variant="primary" className="h-[46px] w-full !rounded-lg px-5 !text-[15px] sm:w-auto" onClick={()=>setEditing(true)}>Continue in quotation editor</Button><span className="text-sm muted">Complete the pricing and save there</span></div>
      </section></Card>
      <Card className="space-y-4 p-4 sm:p-5"><h2 className="text-[17px] font-semibold text-ink-900 dark:text-white">Review before issuing</h2><ReviewNotes result={result}/><p className="text-sm muted">These notes stay on screen in the editor. They are never shown to the client.</p></Card>
    </div>
    <AIHelp/>
  </div>;
  const short=prompt.trim().length<MIN;
  return <form className="max-w-[820px] space-y-5" onSubmit={e=>{e.preventDefault();void generate();}}>
    <div><label htmlFor="ai-job" className="block text-[17px] font-semibold text-ink-900 dark:text-white">Describe the work to be quoted</label><textarea id="ai-job" className="input mt-2.5 !h-auto !min-h-40 !rounded-lg !border-ink-400 !px-4 !py-3 !text-base" maxLength={6000} value={prompt} readOnly={busy} onChange={e=>setPrompt(e.target.value)} placeholder="Example: Install two water tanks, connect the pipes and test for leaks. The client will supply the tanks."/></div>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><Button type="submit" variant="primary" className="h-[46px] w-full !rounded-lg px-5 !text-[15px] sm:w-auto" loading={busy} disabled={short||busy}>{busy?'Preparing draft…':'Generate draft'}</Button>{busy&&<Button className="h-[46px] w-full !rounded-lg px-5 !text-[15px] font-semibold sm:w-auto" onClick={e=>{e.preventDefault();stop.current?.abort();}}>Stop</Button>}
      <p role="status" className="text-sm muted">{short&&prompt.trim()?'Add more detail to generate a draft.':'This may take up to a minute. Nothing is saved yet.'}</p></div>
    {problem&&<MylaProblem problem={problem}/>}
    {!busy&&<Card className="p-4 sm:p-5"><h2 className="font-semibold text-ink-900 dark:text-white">For an accurate draft, include</h2><ul className="mt-2 list-disc space-y-1.5 pl-5 text-[15px] muted"><li>the work required and its location</li><li>dimensions or quantities, where known</li><li>materials the client will supply</li><li>any exclusions or site conditions</li></ul></Card>}
    <AIHelp/>
  </form>;
}
/** Review notes stay beside the editor; they are never part of the quotation. */
function ReviewNotes({result}:{result:Result}){
  const prices=result.draft.items.filter(i=>!(i.unitPrice>0)).length,sizes=result.unmeasured?.length||0;
  const missing=[...result.questions,...(sizes?[`Quantity for ${sizes} ${sizes===1?'item':'items'}. The editor shows 1 until you change it.`]:[]),...(prices?[`Unit price for ${prices} ${prices===1?'item':'items'}. The editor shows 0 until you change it.`]:[])];
  const list=(title:string,items:string[])=>items.length>0&&<section><h3 className="text-[15px] font-semibold text-ink-900 dark:text-white">{title}</h3><ul className="mt-1.5 list-disc space-y-1.5 pl-5 text-[15px]">{items.map((x,i)=><li key={i}>{x}</li>)}</ul></section>;
  return <>{list('Missing information',missing)}{list('Assumptions',result.assumptions)}{list('Verify',result.warnings)}</>;
}
