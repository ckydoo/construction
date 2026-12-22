'use client';
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {Button,Card,Icon} from './ui';
import AIHelp from './AIHelp';
import MylaActions from './MylaActions';
import MylaProblem,{askServer,problemFrom,type Problem} from './MylaProblem';
import {orgApi} from '@/lib/client';
import {MYLA_LABELS,type MylaAnswer,type MylaResource} from '@/lib/ask-myla';

/** Built-in searches. They never use the AI service, so they run at once. */
const SEARCHES:{resource:MylaResource;icon:string;text:string}[]=[
  {resource:'estimates',icon:'FileText',text:'Which quotations are awaiting a decision?'},
  {resource:'arInvoices',icon:'Wallet',text:'Which invoices are overdue?'},
  {resource:'tasks',icon:'ListChecks',text:'Show overdue tasks'},
  {resource:'clients',icon:'Users',text:'How many clients do we have?'},
  {resource:'projects',icon:'HardHat',text:'Show my recent jobs'},
];
const CHANGE='Update the phone number of ';

export default function AskMyla({org,resources,canChangeClients}:{org:string;resources:MylaResource[];canChangeClients:boolean}){
  const [question,setQuestion]=useState(''),[busy,setBusy]=useState(false),[problem,setProblem]=useState<Problem|null>(null);
  const [result,setResult]=useState<MylaAnswer|null>(null),[round,setRound]=useState(0),[changing,setChanging]=useState(false);
  const locked=useRef(false),stop=useRef<AbortController|null>(null),box=useRef<HTMLInputElement>(null),heading=useRef<HTMLHeadingElement>(null);
  const searches=[...SEARCHES.filter(s=>resources.includes(s.resource)),...resources.filter(r=>!SEARCHES.some(s=>s.resource===r)).map(r=>({resource:r,icon:'Search',text:`Count ${MYLA_LABELS[r].toLowerCase()}`}))].slice(0,4);
  useEffect(()=>{if(result&&!result.actionIntent)heading.current?.focus();},[result]);
  async function ask(text:string){
    const q=text.trim();if(locked.current||changing||q.length<3)return;
    locked.current=true;setQuestion(q);setBusy(true);setProblem(null);setResult(null);
    const control=stop.current=new AbortController();
    try{setResult(await askServer(orgApi(org,'ai/ask'),{question:q,consent:true},90000,control.signal));setRound(n=>n+1);}
    catch(e){if(!control.signal.aborted)setProblem(problemFrom(e,'The request timed out. No records were changed. Please try again.'));}
    finally{locked.current=false;setBusy(false);}
  }
  function clear(){setResult(null);setProblem(null);setQuestion('');box.current?.focus();}
  const start=!busy&&!result&&!problem;
  return <div className="max-w-[820px] space-y-5">
    <form onSubmit={e=>{e.preventDefault();void ask(question);}} className="flex gap-2 sm:gap-2.5">
      <label htmlFor="myla-question" className="sr-only">Your question</label>
      <input ref={box} id="myla-question" type="text" autoComplete="off" enterKeyHint="send" className="input !h-[50px] min-w-0 flex-1 !rounded-lg !border-ink-400 !px-4 !text-base sm:!h-[54px]" maxLength={2000} readOnly={busy||changing} value={question} onChange={e=>setQuestion(e.target.value)} placeholder="Ask a question or request a change"/>
      <Button type="submit" variant="primary" aria-label="Ask" className="!h-[50px] w-[50px] shrink-0 !rounded-lg !px-0 !text-[15px] sm:!h-[54px] sm:w-[104px]" disabled={busy||changing||question.trim().length<3}><Icon name="ArrowUp" size={22} className="sm:hidden"/><span className="hidden sm:inline">Ask</span></Button>
    </form>
    {start&&<section className="space-y-3"><h2 className="text-[17px] font-semibold text-ink-900 dark:text-white">Suggested questions</h2>
      <Card className="p-1.5">
        {searches.map(s=><Example key={s.text} icon={s.icon} text={s.text} onClick={()=>void ask(s.text)}/>)}
        {canChangeClients&&<Example icon="Pencil" text="Update a client’s phone number" onClick={()=>{setQuestion(CHANGE);requestAnimationFrame(()=>{box.current?.focus();box.current?.setSelectionRange(CHANGE.length,CHANGE.length);});}}/>}
      </Card></section>}
    {busy&&<Card className="space-y-1.5 p-4 sm:p-5"><div role="status"><h2 className="flex items-center gap-2.5 text-lg font-semibold text-ink-900 dark:text-white"><Icon name="Loader2" size={18} className="animate-spin text-brand-600"/>Searching your records…</h2><p className="mt-1.5 text-[15px]">This can take up to a minute. No records are being changed.</p></div>
      <div className="pt-2"><Button className="h-11 !rounded-lg px-5 !text-sm font-semibold" onClick={()=>stop.current?.abort()}>Stop</Button></div></Card>}
    {problem&&<MylaProblem problem={problem} searches>{problem.code==='MYLA_LIMIT'?<Button className="h-11 !rounded-lg px-4 !text-sm font-semibold" onClick={clear}>View suggested searches</Button>:<Button className="h-11 !rounded-lg px-4 !text-sm font-semibold" onClick={()=>void ask(question)}>Try again</Button>}</MylaProblem>}
    {result?.actionIntent?<MylaActions key={round} org={org} intent={result.actionIntent} onBusyChange={setChanging} onClose={clear}/>
      :result&&<Answer result={result} heading={heading}/>}
    <AIHelp ask/>
  </div>;
}
function Example({icon,text,onClick}:{icon:string;text:string;onClick:()=>void}){
  return <button type="button" onClick={onClick} className="flex min-h-[52px] w-full items-center gap-3.5 rounded-lg px-3 py-3 text-left text-[15px] font-medium transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 dark:hover:bg-ink-800 sm:px-4"><Icon name={icon} size={19} className="shrink-0 muted"/><span className="flex-1">{text}</span><Icon name="ChevronRight" size={18} className="shrink-0 muted"/></button>;
}
function Answer({result,heading}:{result:MylaAnswer;heading:React.RefObject<HTMLHeadingElement|null>}){
  const time=new Date(result.checkedAt).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
  const list=result.records.length>0;
  return <Card><section aria-label="Answer">
    <h2 ref={heading} tabIndex={-1} className="px-3.5 pt-4 text-lg font-semibold leading-snug tracking-tight text-ink-900 outline-none dark:text-white sm:px-5 sm:pt-5 sm:text-xl">{result.answer}</h2>
    {!list&&result.note&&<p className="px-3.5 pt-1.5 text-[15px] sm:px-5">{result.note.replace(/[^.]$/,'$&.')}</p>}
    <div className="px-1.5 pt-2.5">{result.records.map(r=><Link key={r.id} href={r.href} className="flex items-center gap-3 rounded-lg px-2 py-3 transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 dark:hover:bg-ink-800 sm:gap-5 sm:px-3.5">
      <div className="min-w-0 flex-1"><p className="break-words text-[15px] font-semibold text-ink-900 dark:text-white">{r.title}</p>{r.detail&&<p className="mt-0.5 text-[13px] muted sm:text-sm">{r.detail}</p>}{r.amount&&<p className="mt-1 text-[15px] font-semibold tabular-nums sm:hidden">{r.amount}</p>}</div>
      {r.amount&&<p className="hidden shrink-0 text-[15px] font-semibold tabular-nums sm:block">{r.amount}</p>}<Icon name="ChevronRight" size={18} className="shrink-0 muted"/></Link>)}</div>
    {(list||result.register)&&<div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 px-3.5 pb-2.5 pt-1.5 text-sm sm:px-5"><span className="muted">{list?`${result.note} at ${time}`:`Checked at ${time}`}</span>{result.register&&<Link href={result.register.href} className="flex min-h-10 items-center font-semibold text-brand-800 hover:underline dark:text-brand-300">{result.register.label}</Link>}</div>}
  </section></Card>;
}
