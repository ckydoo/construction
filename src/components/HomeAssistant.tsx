'use client';
/* Myla Assistant on Home. The question or file is handed to the assistant page,
 * where the answer appears. On a free trial, whoever manages billing sees what
 * the assistant does and where to get it. */
import {useRef,useState} from 'react';
import Link from '@/components/AppLink';
import {useRouter} from 'next/navigation';
import {Card,Icon} from './ui';
import AIHelp from './AIHelp';
import {isExternal} from '@/lib/catalog';
import {aiSubscriptionAllowed} from '@/lib/ai-entitlement';
import {mylaResources} from '@/lib/ask-myla';
import {DOC_ACCEPT} from '@/lib/doc-read';
import {homeSearches,setMylaStart,type MylaStart} from '@/lib/myla-start';

const CHIP='inline-flex min-h-10 items-center gap-2 rounded-full border divider px-[15px] text-sm font-medium text-ink-900 transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 dark:text-white dark:hover:bg-ink-800';
const Title=()=><h2 className="flex items-center gap-2 text-[17px] font-semibold text-ink-900 dark:text-white"><Icon name="Sparkles" size={20} className="shrink-0 text-brand-500"/>Myla Assistant</h2>;

export default function HomeAssistant({org,meta}:{org:string;meta:any}){
  const router=useRouter(),picker=useRef<HTMLInputElement>(null),[question,setQuestion]=useState('');
  const {billing,role,config,user}=meta,resources=mylaResources(role,config);
  if(!resources.length||user?.temporaryPassword)return null;
  if(!aiSubscriptionAllowed(billing?.status)){
    if(!billing?.enabled||billing.status!=='trialing'||!['OWNER','ADMIN'].includes(role))return null;
    return <Card className="flex flex-col gap-3.5 p-3.5 sm:flex-row sm:items-center sm:gap-6 sm:px-5 sm:py-[18px]">
      <div data-testid="home-assistant-trial" className="min-w-0 flex-1"><Title/><p className="mt-1 text-[15px] muted">Ask about your jobs and money, or have Myla read a BOQ, quotation or bill. Included when you move to a paid plan.</p></div>
      <Link href={`/${org}/billing`} className="btn-outline h-11 min-w-[92px] rounded-lg border-slate-300 px-4 text-sm font-semibold">See plans</Link>
    </Card>;
  }
  const writable=billing?.writable!==false&&!billing?.readOnly,canAdd=writable&&!isExternal(role);
  const page=`/${org}/ai-assistant`;
  const go=(start:MylaStart)=>{setMylaStart(org,start);router.push(page);};
  const [first,second]=homeSearches(resources);
  return <Card className="p-3.5 sm:px-5 sm:py-[18px]">
    <section data-testid="home-assistant" aria-label="Myla Assistant">
      <div className="flex items-center justify-between gap-4"><Title/><Link href={`${page}?chats=1`} className="shrink-0 text-sm font-semibold text-brand-800 hover:underline dark:text-brand-300"><span className="sm:hidden">Past chats</span><span className="hidden sm:inline">See past chats</span></Link></div>
      <form onSubmit={e=>{e.preventDefault();if(question.trim())go({question});}} className={`mt-3.5 flex items-center gap-1.5 rounded-[26px] bg-slate-100 p-1.5 focus-within:outline focus-within:outline-2 focus-within:outline-brand-500 dark:bg-ink-800 ${canAdd?'':'pl-5'}`}>
        {canAdd&&<><input ref={picker} type="file" multiple accept={DOC_ACCEPT} className="sr-only" tabIndex={-1} aria-label="Files for Myla to read" onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value='';if(files.length)go({question,files});}}/>
          <button type="button" aria-label="Add a file or photo" title="Add a PDF, photo, Word or Excel file" onClick={()=>picker.current?.click()} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-900 transition hover:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 dark:text-white dark:hover:bg-ink-700"><Icon name="Plus" size={21}/></button></>}
        <label htmlFor="home-question" className="sr-only">Your question</label>
        <input id="home-question" autoComplete="off" enterKeyHint="send" maxLength={2000} value={question} onChange={e=>setQuestion(e.target.value)} placeholder={canAdd?'Ask a question or add a file':'Ask a question'} className="h-11 min-w-0 flex-1 bg-transparent text-base text-ink-900 outline-none placeholder:text-slate-500 dark:text-white dark:placeholder:text-slate-400"/>
        <button type="submit" aria-label="Send" title="Send" disabled={!question.trim()} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-500 text-ink-900 transition hover:bg-brand-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:bg-slate-300 disabled:text-white dark:disabled:bg-ink-700 dark:disabled:text-ink-400"><Icon name="ArrowUp" size={21} strokeWidth={2.2}/></button>
      </form>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Suggested questions">
        {first&&<button type="button" className={CHIP} onClick={()=>go({question:first.text})}><Icon name={first.icon} size={16} className="shrink-0 muted"/>{first.text}</button>}
        {canAdd&&<button type="button" className={CHIP} onClick={()=>picker.current?.click()}><Icon name="ScanText" size={16} className="shrink-0 muted"/><span className="sm:hidden">Read a BOQ or bill</span><span className="hidden sm:inline">Read a BOQ, quotation or bill</span></button>}
        {second&&<button type="button" className={`${CHIP} ${canAdd?'max-sm:hidden':''}`} onClick={()=>go({question:second.text})}><Icon name={second.icon} size={16} className="shrink-0 muted"/>{second.text}</button>}
      </div>
      <div className="mt-3"><AIHelp ask left/></div>
    </section>
  </Card>;
}
