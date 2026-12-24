'use client';
/* One conversation with Myla: questions, the checks behind each answer, and
 * changes waiting for approval. A saved chat reopens with its records read again. */
import {useCallback,useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {Button,Icon} from './ui';
import AIHelp from './AIHelp';
import MylaActions from './MylaActions';
import MylaText,{plainText} from './MylaText';
import MylaProblem,{problemFrom,type Problem} from './MylaProblem';
import {chatsKey} from './MylaChatHistory';
import {apiGet,orgApi} from '@/lib/client';
import {askMyla} from '@/lib/myla-stream';
import {chooseDocs,readFiles} from '@/lib/doc-client';
import {DOC_ACCEPT,type DocRead} from '@/lib/doc-read';
import DocumentAnswer from './DocumentAnswer';
import {isExternalFileDrag} from './FileDropZone';
import {mylaFollowUps,MYLA_LABELS,type MylaAnswer,type MylaChatSummary,type MylaOutcome,type MylaRecord,type MylaResource,type MylaTurn} from '@/lib/ask-myla';

/** Built-in searches. They never use the AI service, so they run at once. */
const SEARCHES:{resource:MylaResource;icon:string;text:string}[]=[
  {resource:'estimates',icon:'FileText',text:'Which quotations are awaiting a decision?'},
  {resource:'arInvoices',icon:'Wallet',text:'Which invoices are overdue?'},
  {resource:'tasks',icon:'ListChecks',text:'Show overdue tasks'},
  {resource:'clients',icon:'Users',text:'How many clients do we have?'},
  {resource:'projects',icon:'HardHat',text:'Show my recent jobs'},
];
const CHANGE='Update the phone number of ';
type Turn={key:string;id?:string;question:string;state:'busy'|'done'|'stopped'|'failed';steps:string[];reply?:MylaAnswer;problem?:Problem;outcome?:MylaOutcome;live?:boolean;unsaved?:boolean;
  /** Files sent with this question, where they were kept, and every line found in them. */
  files?:File[];kept?:{ids?:string[]};read?:DocRead};
const LINK='font-semibold text-brand-800 hover:underline dark:text-brand-300';

export default function AskMyla({org,chatId,onSaved,resources,canChangeClients,canRead}:{org:string;chatId:string|null;onSaved:(id:string)=>void;resources:MylaResource[];canChangeClients:boolean;canRead:boolean}){
  const qc=useQueryClient();
  const [turns,setTurns]=useState<Turn[]>([]),[question,setQuestion]=useState(''),[files,setFiles]=useState<File[]>([]),[refused,setRefused]=useState(''),[over,setOver]=useState(false);
  const picker=useRef<HTMLInputElement>(null);
  // The chat these turns belong to. It changes without a reload when a new chat is first saved.
  const [shown,setShown]=useState<string|null>(null);
  const stop=useRef<AbortController|null>(null),view=useRef(0),count=useRef(0),box=useRef<HTMLTextAreaElement>(null),last=useRef<HTMLElement>(null);
  const stored=useQuery<{id:string;title:string;turns:MylaTurn[]}>({queryKey:['myla-chat',org,chatId],queryFn:()=>apiGet(orgApi(org,`ai/chats/${chatId}`)),enabled:!!chatId&&chatId!==shown,staleTime:0,gcTime:0,retry:1,refetchOnWindowFocus:false});
  const busy=turns.some(t=>t.state==='busy');
  const loading=!!chatId&&chatId!==shown;
  useEffect(()=>{
    if(chatId===shown)return;
    // Another chat was opened. An answer still on its way is saved to its own chat.
    view.current++;stop.current=null;setTurns([]);setQuestion('');setFiles([]);setRefused('');setShown(null);
  // Only a new address opens another chat.
  },[chatId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{
    if(!stored.data||stored.data.id!==chatId||chatId===shown)return;
    setTurns(stored.data.turns.map(t=>({key:t.id,id:t.id,question:t.question,state:'done',steps:t.reply.steps||[],reply:t.reply,outcome:t.outcome})));setShown(chatId);
    requestAnimationFrame(()=>window.scrollTo({top:document.documentElement.scrollHeight}));
  },[stored.data,chatId,shown]);
  // The box grows with the question, up to about six lines.
  useEffect(()=>{const el=box.current;if(!el)return;el.style.height='auto';el.style.height=`${Math.min(el.scrollHeight,168)}px`;},[question]);
  // The new question moves to the top, so its answer is read from the start.
  const asked=turns.filter(t=>t.live).length;
  useEffect(()=>{if(asked)last.current?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});},[asked]);

  const ask=useCallback(async(text:string,replace?:string,docs?:Pick<Turn,'files'|'kept'>)=>{
    const sent=docs?.files||[],some=!!docs&&(sent.length>0||!!docs.kept?.ids?.length),typed=text.trim(),q=typed||(some?`Read ${sent.map(f=>f.name).join(', ')}`:'');
    if(stop.current||loading||!q)return;
    const control=stop.current=new AbortController(),mine=view.current,key=`new-${++count.current}`;
    const change=(patch:(t:Turn)=>Partial<Turn>)=>{if(view.current===mine)setTurns(all=>all.map(t=>t.key===key?{...t,...patch(t)}:t));};
    setQuestion('');setTurns(all=>[...all.filter(t=>t.key!==replace),{key,question:q,state:'busy',steps:[],live:true,...(some?{files:sent,kept:docs?.kept||{}}:{})}]);
    try{
      // "Read 3 of 9 parts" replaces the count before it.
      const part=/^Read \d+ of/,onStep=(step:string)=>change(t=>({steps:[...(part.test(step)&&part.test(t.steps.at(-1)||'')?t.steps.slice(0,-1):t.steps),step]}));
      const kept=docs?.kept||{};
      const {saved,read,...reply}=some?await readFiles({org,files:sent,question:/^Read \S.*\.\w{3,4}$/.test(typed)?'':typed,chat:shown,stop:control.signal,onStep,kept})
        :{read:undefined,...await askMyla(orgApi(org,'ai/ask'),{question:q,consent:true,chat:shown},115000,control.signal,onStep)};
      if(some)void qc.invalidateQueries({queryKey:['library',org]});
      change(()=>({state:'done',read,...(some?{kept}:{}),reply,steps:reply.steps||[],id:saved?saved.turnId:undefined,unsaved:!saved}));
      if(saved){
        const entry:MylaChatSummary={id:saved.chatId,title:saved.title,updatedAt:new Date().toISOString()};
        qc.setQueryData<{chats:MylaChatSummary[]}>(chatsKey(org),d=>d&&{chats:[{...entry,title:d.chats.find(c=>c.id===entry.id)?.title||entry.title},...d.chats.filter(c=>c.id!==entry.id)]});
        if(view.current===mine&&!shown){setShown(saved.chatId);onSaved(saved.chatId);}
      }
    }catch(e){
      if(control.signal.aborted)change(()=>({state:'stopped'}));
      else change(()=>({state:'failed',problem:problemFrom(e,'The request timed out. No records were changed. Please try again.')}));
    }finally{if(stop.current===control)stop.current=null;}
  },[org,shown,loading,onSaved,qc]);
  function attach(more:File[]){if(!more.length||!canRead)return;const got=chooseDocs(files,more);setFiles(got.files);setRefused(got.problem);box.current?.focus();}
  function submit(){if(stop.current||loading||!(question.trim()||files.length))return;const chosen=files;setFiles([]);setRefused('');void ask(question,undefined,chosen.length?{files:chosen}:undefined);}
  const again=(t:Turn)=>ask(t.question,t.key,t.files||t.kept?{files:t.files,kept:t.kept}:undefined);
  function suggestChange(){setQuestion(CHANGE);requestAnimationFrame(()=>{box.current?.focus();box.current?.setSelectionRange(CHANGE.length,CHANGE.length);});}

  const searches=[...SEARCHES.filter(s=>resources.includes(s.resource)),...resources.filter(r=>!SEARCHES.some(s=>s.resource===r)).map(r=>({resource:r,icon:'Search',text:`Count ${MYLA_LABELS[r].toLowerCase()}`}))].slice(0,canChangeClients?3:4);
  const empty=!turns.length&&!loading;
  return <div onDragOver={e=>{if(canRead&&isExternalFileDrag(e)){e.preventDefault();setOver(true);}}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setOver(false);}} onDrop={e=>{if(!canRead||!isExternalFileDrag(e))return;e.preventDefault();setOver(false);attach(Array.from(e.dataTransfer.files));}} className="mx-auto flex min-h-[calc(100dvh-212px)] w-full max-w-[760px] flex-col lg:min-h-[calc(100dvh-160px)]">
    <div className="flex-1" aria-busy={busy||loading}>
      {loading&&(stored.isError?<div role="alert" className="space-y-2 py-10 text-center"><h2 className="text-lg font-semibold text-ink-900 dark:text-white">This chat could not be opened</h2><p className="text-[15px] muted">{stored.error instanceof Error?stored.error.message:'Please try again.'}</p><Button className="h-11 !rounded-lg px-4 !text-sm font-semibold" onClick={()=>void stored.refetch()}>Try again</Button></div>
        :<p role="status" className="flex items-center justify-center gap-2.5 py-16 text-[15px] muted"><Icon name="Loader2" size={17} className="animate-spin text-brand-600"/>Opening chat and checking its records…</p>)}
      {empty&&<section className="pb-6 pt-6 sm:pt-[12vh]"><h2 className="text-center text-2xl font-semibold tracking-tight text-ink-900 dark:text-white sm:text-[28px]">How can I help?</h2>
        <p className="mt-2 text-center text-[15px] muted">Ask about your jobs, money, people or stock{canRead?', or add a BOQ, quotation or photo for Myla to read':', or request a change'}.</p>
        <div className="mt-7 grid gap-2.5 sm:grid-cols-2" role="group" aria-label="Suggested questions">
          {canRead&&<Suggestion icon="ScanText" text="Read a BOQ, quotation or bill" onClick={()=>picker.current?.click()}/>}
          {searches.slice(0,canRead?searches.length-1:undefined).map(s=><Suggestion key={s.text} icon={s.icon} text={s.text} onClick={()=>void ask(s.text)}/>)}
          {canChangeClients&&<Suggestion icon="Pencil" text="Update a client’s phone number" onClick={suggestChange}/>}
        </div></section>}
      <div className="space-y-8 pb-8">{turns.map((t,i)=>{
        const newest=i===turns.length-1,before=turns.slice(0,i).reverse().find(x=>x.reply?.records.length);
        const recent=before?.reply?.resource===t.reply?.actionIntent?.resource?before?.reply?.records.slice(0,5):undefined;
        return <article key={t.key} ref={newest?last:undefined} aria-label={`Question: ${t.question}`} className={`scroll-mt-20 space-y-4 lg:scroll-mt-24 ${newest&&t.live&&i>0?'min-h-[calc(100dvh-330px)] lg:min-h-[calc(100dvh-290px)]':''}`}>
          <div className="flex flex-col items-end gap-1.5">{t.files?.map((f,n)=><FileChip key={n} name={f.name}/>)}<p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-slate-100 px-4 py-2.5 text-[15px] leading-relaxed text-ink-900 dark:bg-ink-800 dark:text-white">{t.question}</p></div>
          <div className="space-y-3">
            <Progress turn={t}/>
            {t.state==='stopped'&&<p role="status" className="text-[15px] muted">Stopped. No records were changed. <button type="button" className={LINK} onClick={()=>void again(t)}>Ask again</button></p>}
            {t.problem&&<MylaProblem problem={t.problem} searches>{t.problem.code!=='MYLA_LIMIT'&&newest&&<Button className="h-11 !rounded-lg px-4 !text-sm font-semibold" onClick={()=>void again(t)}>Try again</Button>}</MylaProblem>}
            {t.reply?.chat&&t.reply.actionIntent&&<MylaText text={t.reply.answer} links={t.reply.links}/>}
            {t.reply&&(t.reply.actionIntent?t.live?<MylaActions org={org} intent={t.reply.actionIntent} turnId={t.id} recent={recent}/>:<Outcome outcome={t.outcome}/>
              :<Answer reply={t.reply} saved={!t.live} onRepeat={newest&&!busy&&!t.reply.doc?()=>void ask(t.question):undefined}/>)}
            {t.reply?.doc&&<DocumentAnswer org={org} doc={t.reply.doc} read={t.read} files={t.files} onAgain={!busy&&t.reply.doc.files.every(f=>f.id)?()=>void ask(t.question,t.live?t.key:undefined,{files:[],kept:{ids:t.reply!.doc!.files.map(f=>f.id!)}}):undefined}/>}
            {t.unsaved&&<p className="text-sm muted">This answer could not be saved to your chat history.</p>}
            {newest&&t.state==='done'&&!t.reply?.actionIntent&&<FollowUps items={mylaFollowUps(t.reply?.resource,t.reply?.filter).filter(x=>resources.includes(t.reply!.resource!)&&x!==t.question)} onAsk={x=>void ask(x)}/>}
          </div>
        </article>;})}</div>
    </div>
    <div className="app-canvas sticky bottom-[calc(76px+env(safe-area-inset-bottom,0px))] z-10 -mx-4 px-4 pb-2.5 pt-2 sm:mx-0 sm:px-0 lg:bottom-0 lg:pb-4">
      {refused&&<p role="alert" className="mb-1.5 px-2 text-sm text-red-700 dark:text-red-300">{refused}</p>}
      <form onSubmit={e=>{e.preventDefault();submit();}} className={`rounded-[26px] bg-slate-100 p-1.5 focus-within:outline focus-within:outline-2 focus-within:outline-brand-500 dark:bg-ink-800 ${over?'outline outline-2 outline-dashed outline-brand-500':''}`}>
        {over&&<p className="px-4 py-2 text-[15px] font-medium text-ink-900 dark:text-white">Drop the files here</p>}
        {files.length>0&&<ul aria-label="Files to send" className="flex flex-wrap gap-2 p-1.5">{files.map((f,i)=><li key={i}><FileChip name={f.name} onRemove={()=>setFiles(files.filter((_,n)=>n!==i))}/></li>)}</ul>}
        <div className={`flex items-end gap-1.5 ${canRead?'':'pl-3.5'}`}>
        {canRead&&<><input ref={picker} type="file" multiple accept={DOC_ACCEPT} className="sr-only" tabIndex={-1} aria-label="Files for Myla to read" onChange={e=>{attach(Array.from(e.target.files||[]));e.target.value='';}}/>
          <button type="button" aria-label="Add a file or photo" title="Add a PDF, photo, Word or Excel file" disabled={busy||loading} onClick={()=>picker.current?.click()} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-900 transition hover:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-40 dark:text-white dark:hover:bg-ink-700"><Icon name="Plus" size={21}/></button></>}
        <label htmlFor="myla-question" className="sr-only">Your question</label>
        <textarea ref={box} id="myla-question" rows={1} autoComplete="off" enterKeyHint="send" maxLength={2000} value={question} onChange={e=>setQuestion(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();submit();}}} onPaste={e=>{const pasted=Array.from(e.clipboardData.files);if(pasted.length&&canRead){e.preventDefault();attach(pasted);}}} placeholder={files.length?'Add a question, or just send':canRead?'Ask a question or add a file':"Ask a question or request a change"} className="max-h-[168px] min-w-0 flex-1 resize-none bg-transparent py-2.5 text-base leading-6 text-ink-900 outline-none placeholder:text-slate-500 dark:text-white dark:placeholder:text-slate-400"/>
        {busy?<button type="button" aria-label="Stop" title="Stop" onClick={()=>stop.current?.abort()} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ink-900 text-white transition hover:bg-ink-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 dark:bg-white dark:text-ink-900"><span className="h-3.5 w-3.5 rounded-[3px] bg-current"/></button>
          :<button type="submit" aria-label="Send" title="Send" disabled={loading||!(question.trim()||files.length)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-500 text-ink-900 transition hover:bg-brand-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:bg-slate-300 disabled:text-white dark:disabled:bg-ink-700 dark:disabled:text-ink-400"><Icon name="ArrowUp" size={21} strokeWidth={2.2}/></button>}
        </div>
      </form>
      <div className="mt-2 px-2"><AIHelp ask/></div>
    </div>
  </div>;
}
function Suggestion({icon,text,onClick}:{icon:string;text:string;onClick:()=>void}){
  return <button type="button" onClick={onClick} className="flex min-h-[56px] items-center gap-3 rounded-xl bg-slate-50 px-4 py-3 text-left text-[15px] font-medium text-ink-900 transition hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 dark:bg-ink-900 dark:text-white dark:hover:bg-ink-800"><Icon name={icon} size={18} className="shrink-0 muted"/><span>{text}</span></button>;
}
/** The checks the server really made: listed while they run, folded away after. */
function Progress({turn}:{turn:Turn}){
  const {steps,state}=turn;
  if(state==='busy')return <div role="status" className="space-y-2 text-[15px]">{(steps.length?steps:['Sending your question']).map((s,i,all)=>{const now=i===all.length-1;return <p key={i} className={`flex items-center gap-2.5 ${now?'font-medium text-ink-900 dark:text-white':'muted'}`}><Icon name={now?'Loader2':'Check'} size={16} className={now?'animate-spin text-brand-600 motion-reduce:animate-none':'text-emerald-600 dark:text-emerald-400'}/>{s}{now&&'…'}</p>;})}</div>;
  if(state!=='done'||!steps.length)return null;
  return <details className="group text-sm muted"><summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1.5 hover:text-ink-900 dark:hover:text-white [&::-webkit-details-marker]:hidden"><Icon name="Check" size={15} className="text-emerald-600 dark:text-emerald-400"/>Completed {steps.length} {steps.length===1?'step':'steps'}<Icon name="ChevronRight" size={14} className="transition group-open:rotate-90"/></summary><ol className="mt-1 space-y-1.5 pb-1 pl-[21px]">{steps.map((s,i)=><li key={i}>{s}</li>)}</ol></details>;
}
function when(iso:string,saved:boolean){
  const d=new Date(iso),time=d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
  return saved?`${d.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})} at ${time}`:time;
}
function Answer({reply,saved,onRepeat}:{reply:MylaAnswer;saved:boolean;onRepeat?:()=>void}){
  const [copied,setCopied]=useState(false);
  const {records,note='',missing=0}=reply,stop=(s:string)=>s.replace(/[^.]$/,'$&.');
  async function copy(){
    const text=[plainText(reply.answer),...records.map((r:MylaRecord)=>`- ${[r.title,r.detail,r.amount].filter(Boolean).join(' · ')}`),note&&stop(note)].filter(Boolean).join('\n');
    try{await navigator.clipboard.writeText(text);setCopied(true);setTimeout(()=>setCopied(false),2000);}catch{/* the answer can still be selected */}
  }
  const tool='inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-medium muted transition hover:bg-slate-100 hover:text-ink-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 dark:hover:bg-ink-800 dark:hover:text-white';
  return <section aria-label="Answer" className="space-y-3">
    <div role={saved?undefined:'status'}>{reply.chat?<MylaText text={reply.answer} links={reply.links}/>:<h2 className="text-lg font-semibold leading-snug tracking-tight text-ink-900 dark:text-white">{reply.answer}</h2>}
      {!records.length&&note&&<p className="mt-1.5 text-[15px] leading-relaxed">{stop(note)}</p>}</div>
    {records.length>0&&<ul className="-mx-3 space-y-0.5">{records.map(r=><li key={r.id}><Link href={r.href} className="flex items-center gap-3 rounded-xl px-3 py-2.5 transition hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 dark:hover:bg-ink-800 sm:gap-5">
      <div className="min-w-0 flex-1"><p className="break-words text-[15px] font-semibold text-ink-900 dark:text-white">{r.title}</p>{r.detail&&<p className="mt-0.5 text-sm muted">{r.detail}</p>}{r.amount&&<p className="mt-1 text-[15px] font-semibold tabular-nums sm:hidden">{r.amount}</p>}</div>
      {r.amount&&<p className="hidden shrink-0 text-[15px] font-semibold tabular-nums sm:block">{r.amount}</p>}<Icon name="ChevronRight" size={17} className="shrink-0 muted"/></Link></li>)}</ul>}
    {missing>0&&<p className="text-sm muted">{missing===1?'1 record from this answer is':`${missing} records from this answer are`} no longer available to you.</p>}
    <p className="text-sm muted">{records.length>0?`${note} · ${when(reply.checkedAt,saved)}`:`Checked ${saved?'on':'at'} ${when(reply.checkedAt,saved)}`}{saved&&records.length>0&&'. The details above are current.'}</p>
    <div className="-ml-2 flex flex-wrap items-center gap-x-1"><button type="button" className={tool} onClick={()=>void copy()}><Icon name={copied?'Check':'Copy'} size={15}/><span aria-live="polite">{copied?'Copied':'Copy'}</span></button>
      {onRepeat&&<button type="button" className={tool} onClick={onRepeat}><Icon name="RefreshCw" size={15}/>Check again</button>}
      {reply.register&&<Link href={reply.register.href} className={`${tool} !text-brand-800 dark:!text-brand-300`}><Icon name="ArrowUpRight" size={15}/>{reply.register.label}</Link>}</div>
  </section>;
}
function FollowUps({items,onAsk}:{items:string[];onAsk:(text:string)=>void}){
  if(!items.length)return null;
  return <div role="group" aria-label="Suggested follow-ups" className="flex flex-wrap gap-2 pt-1">{items.map(x=><button key={x} type="button" onClick={()=>onAsk(x)} className="min-h-10 rounded-full bg-slate-100 px-4 py-2 text-left text-sm font-medium text-ink-900 transition hover:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 dark:bg-ink-800 dark:text-white dark:hover:bg-ink-700">{x}</button>)}</div>;
}
const OUTCOMES:Record<MylaOutcome['state'],[string,string]>={
  succeeded:['Change approved and saved',''],
  cancelled:['Change cancelled','No records were changed.'],
  none:['Change not submitted','No records were changed.'],
  pending:['Change not approved','No records were changed. Ask again to review it.'],
  failed:['Change not completed','No records were changed.'],
  executing:['Outcome not confirmed','Check the record before requesting this change again.'],
  unknown:['Outcome not confirmed','Check the record before requesting this change again.'],
};
/** A change in a reopened chat. It reports what happened and cannot be approved from here. */
function Outcome({outcome}:{outcome?:MylaOutcome}){
  const [title,text]=OUTCOMES[outcome?.state||'none'];
  return <section aria-label="Requested change" className="space-y-1"><h2 className="text-lg font-semibold leading-snug tracking-tight text-ink-900 dark:text-white">{title}</h2>{outcome?.title&&<p className="break-words text-[15px]">{outcome.title}</p>}{text&&<p className="text-[15px] muted">{text}</p>}{outcome?.href&&<Link href={outcome.href} className={`inline-flex min-h-10 items-center text-sm ${LINK}`}>Open record</Link>}</section>;
}
function FileChip({name,onRemove}:{name:string;onRemove?:()=>void}){
  return <span className="inline-flex max-w-[260px] items-center gap-2 rounded-xl border divider bg-white px-3 py-2 text-sm font-medium text-ink-900 dark:bg-ink-900 dark:text-white"><Icon name={/\.(jpe?g|png|webp|gif|hei[cf])$/i.test(name)?'Image':/\.(xlsx|csv)$/i.test(name)?'FileSpreadsheet':'FileText'} size={17} className="shrink-0 muted"/><span className="truncate">{name}</span>
    {onRemove&&<button type="button" aria-label={`Remove ${name}`} onClick={onRemove} className="-my-1.5 -mr-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-slate-100 dark:hover:bg-ink-800"><Icon name="X" size={16}/></button>}</span>;
}
