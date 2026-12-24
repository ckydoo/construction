'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {useSearchParams} from 'next/navigation';
import {useQuery} from '@tanstack/react-query';
import {apiGet,orgApi} from '@/lib/client';
import {AI_MODES,visibleAIModes,type AIMode,type WritingMode,type WritingDraft} from '@/lib/ai-assistant';
import {canCapability,canWrite,isExternal} from '@/lib/catalog';
import {Button,Card,Drawer,Icon} from './ui';
import MylaChatHistory from './MylaChatHistory';
import QuotationAssistant from './QuotationAssistant';
import AIPlanTasks from './AIPlanTasks';
import AIHelp from './AIHelp';
import AskMyla from './AskMyla';
import {mylaResources} from '@/lib/ask-myla';
import {aiSubscriptionAllowed} from '@/lib/ai-entitlement';
type AssistantTab=AIMode|'ask';
const TAB_LABELS:Record<string,string>={...Object.fromEntries(Object.entries(AI_MODES).map(([k,v])=>[k,v.label])),ask:'Ask',quotation:'Draft a quotation'};
export default function AIAssistant({org}:{org:string}){
  const {data:meta,error}=useQuery<any>({queryKey:['meta',org],queryFn:()=>apiGet(orgApi(org,'meta'))});
  const [selected,setSelected]=useState<AssistantTab|null>(null),[opened,setOpened]=useState<AssistantTab[]>([]);
  const chatId=useSearchParams().get('chat'),[history,setHistory]=useState(false),[fresh,setFresh]=useState(0);
  // Each chat has its own address, so Back, refresh and bookmarks work.
  const address=useCallback((id:string|null,replace=false)=>{const url=`${window.location.pathname}${id?`?chat=${encodeURIComponent(id)}`:''}`;window.history[replace?'replaceState':'pushState'](null,'',url);},[]);
  // Home's "Past chats" opens the list on a phone. Wider screens always show it.
  const listChats=useSearchParams().get('chats')==='1';
  useEffect(()=>{if(listChats){if(!matchMedia('(min-width: 1024px)').matches)setHistory(true);address(null,true);}},[listChats,address]);
  const saved=useCallback((id:string)=>address(id,true),[address]);
  if(error)return <p role="alert">Workspace permissions could not load. Refresh and try again.</p>;
  if(!meta)return <p className="muted">Loading workspace…</p>;
  if(!aiSubscriptionAllowed(meta.billing?.status))return null;
  const readable=mylaResources(meta.role,meta.config);
  const writable=meta.billing?.writable!==false&&!meta.billing?.readOnly;
  const modes:AssistantTab[]=[...(readable.length?['ask' as const]:[]),...(writable?visibleAIModes(meta.role,meta.config):[])];
  if(!modes.length||meta.billing?.access===false||meta.user?.temporaryPassword)return <div className="mx-auto max-w-[1128px] space-y-4"><h1 className="page-title">Myla Assistant</h1><Card className="max-w-[820px] space-y-1.5 p-5"><h2 className="text-lg font-semibold">Myla Assistant is unavailable</h2><p className="text-[15px]">{meta.user?.temporaryPassword?'Change your temporary password to use AI.':!modes.length?'Ask your workspace administrator to enable access to quotations, invoices, jobs or tasks.':'Your workspace is read-only. Ask your administrator to check the subscription.'}</p></Card></div>;
  const mode=selected&&modes.includes(selected)?selected:modes[0];
  // A tab stays in place once opened, so switching never discards work.
  const kept=modes.filter(m=>m===mode||opened.includes(m));
  const canChangeClients=writable&&readable.includes('clients')&&canWrite(meta.role,'clients')&&canCapability(meta.role,'records.update');
  const show=(m:AssistantTab)=>{setOpened([...new Set([...opened,mode,m])]);setSelected(m);setHistory(false);};
  const openChat=(id:string|null)=>{show('ask');if(id!==chatId)address(id);else if(!id)setFresh(n=>n+1);window.scrollTo({top:0});};
  const chats=<MylaChatHistory org={org} current={mode==='ask'?chatId:null} onOpen={openChat} onNew={()=>openChat(null)} tools={modes.filter(m=>m!=='ask').map(m=>({label:TAB_LABELS[m],open:()=>show(m)}))} onDeleted={id=>{if(id===chatId)address(null,true);}}/>;
  const chatting=mode==='ask';
  return <div className={chatting?'flex gap-8':'mx-auto max-w-[1128px]'} data-testid="assistant-page">
    {chatting&&<aside className="sticky top-[84px] hidden h-[calc(100dvh-100px)] w-[248px] shrink-0 lg:block">{chats}</aside>}
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-1">
        {chatting&&<button type="button" aria-label="Chat history" onClick={()=>setHistory(true)} className="btn-ghost btn-icon -ml-2 lg:hidden"><Icon name="History" size={20}/></button>}
        {!chatting&&readable.length>0&&<button type="button" aria-label="Back to chat" title="Back to chat" onClick={()=>show('ask')} className="btn-ghost btn-icon -ml-2"><Icon name="ArrowLeft" size={20}/></button>}
        <h1 className="page-title min-w-0 flex-1 truncate">{chatting?'Myla Assistant':TAB_LABELS[mode]}</h1>
        {chatting&&<button type="button" aria-label="New chat" onClick={()=>openChat(null)} className="btn-ghost btn-icon -mr-2 lg:hidden"><Icon name="SquarePen" size={20}/></button>}
      </div>
      <div className="mt-4">{kept.map(m=><div key={m} hidden={m!==mode}>
        {m==='ask'?<AskMyla key={fresh} org={org} chatId={chatId} onSaved={saved} resources={readable} canChangeClients={canChangeClients} canRead={writable&&!isExternal(meta.role)}/>:m==='quotation'?<QuotationAssistant org={org}/>:<WritingAssistant org={org} mode={m}/>}
      </div>)}</div>
    </div>
    <Drawer open={history} onClose={()=>setHistory(false)} title="Chats" width="max-w-sm"><div className="h-full px-2 pt-3">{chats}</div></Drawer>
  </div>;
}
function WritingAssistant({org,mode}:{org:string;mode:WritingMode}){
  const [prompt,setPrompt]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[draft,setDraft]=useState<WritingDraft|null>(null),[reviewed,setReviewed]=useState(false),[copied,setCopied]=useState(false);
  const [creating,setCreating]=useState(false);
  const lock=useRef(false);
  async function generate(){
    if(lock.current||creating||prompt.trim().length<20)return;lock.current=true;setBusy(true);setError('');setDraft(null);setReviewed(false);setCopied(false);
    try{
      const response=await fetch(orgApi(org,'ai/draft'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode,prompt,consent:true}),signal:AbortSignal.timeout(75000)});
      const body=await response.json();if(!response.ok)throw new Error(body.error||'AI is unavailable.');setDraft(body.draft);
    }catch(e){setError(e instanceof Error&&e.name!=='TimeoutError'?e.message:'The request timed out. Nothing was saved or sent.');}
    finally{lock.current=false;setBusy(false);}
  }
  async function copy(){
    if(!draft||!reviewed)return;
    try{await navigator.clipboard.writeText([draft.title,draft.body,draft.questions.length?'Questions to resolve:\n'+draft.questions.join('\n'):'',draft.assumptions.length?'Assumptions to verify:\n'+draft.assumptions.join('\n'):''].filter(Boolean).join('\n\n'));setCopied(true);setError('');}
    catch{setError('Clipboard access is unavailable. Select and copy the draft text manually.');}
  }
  return <div className="max-w-[820px] space-y-5">
    <Card className="space-y-4 p-5 sm:p-8"><h2 className="text-lg font-semibold">{AI_MODES[mode].label}</h2><p className="text-sm muted">{AI_MODES[mode].hint}</p>
      <label className="block text-sm font-semibold" htmlFor={`ai-notes-${mode}`}>What do you need?</label><textarea id={`ai-notes-${mode}`} className="input min-h-40" maxLength={6000} disabled={busy||creating} value={prompt} onChange={e=>{setPrompt(e.target.value);setDraft(null);setReviewed(false);setCopied(false);}} placeholder={mode==='project-plan'?'Example: Plan a workshop renovation. Include preparation, installation and final checks.':mode==='site-report'?'Example: Today we installed two pumps. Testing is delayed until the seals arrive.':'Example: Write a friendly update explaining that installation is complete and testing is tomorrow.'}/>
      <p className="text-xs muted">{prompt.trim().length<20?'Add a little detail (at least 20 characters).':`${prompt.length}/6000 characters`}</p>
      <AIHelp/>
      <Button variant="primary" className="!h-11 !px-6 !rounded-xl" icon="Sparkles" loading={busy} disabled={busy||creating||prompt.trim().length<20} onClick={generate}>{busy?'Preparing your draft…':'Generate draft'}</Button>{busy&&<p role="status" className="text-xs muted">This may take up to a minute. Nothing is saved or sent.</p>}
    </Card>
    {!!error&&<p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    {draft&&<Card className="space-y-4 p-5 sm:p-8"><p className="text-sm text-amber-800 dark:text-amber-200">Your draft is ready. Check the details before using it.</p>
      <label className="block text-sm font-semibold">Title<input className="input mt-2" disabled={creating} maxLength={150} value={draft.title} onChange={e=>{setDraft({...draft,title:e.target.value});setReviewed(false);setCopied(false);}}/></label>
      <label className="block text-sm font-semibold">Edit your draft<textarea className="input mt-2 min-h-80" disabled={creating} maxLength={12000} value={draft.body} onChange={e=>{setDraft({...draft,body:e.target.value});setReviewed(false);setCopied(false);}}/></label>
      {([['Missing details',draft.questions],['Check these assumptions',draft.assumptions]] as const).map(([label,items])=>items.length>0&&<section key={label}><h3 className="font-semibold">{label}</h3><ul className="list-disc pl-5 text-sm">{items.map((s,i)=><li key={i}>{s}</li>)}</ul></section>)}
      <p className="text-xs muted">Edit the draft above. Copying also includes any missing details and assumptions.</p>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={reviewed} onChange={e=>{setReviewed(e.target.checked);setCopied(false);}}/>I’ve reviewed the draft and checked its details.</label>
      <Button variant="primary" disabled={!reviewed||!draft.body.trim()||!draft.title.trim()} onClick={copy}>Copy draft</Button>{copied&&<p role="status" className="text-sm">Copied. Nothing has been saved or sent.</p>}
      {mode==='project-plan'&&<AIPlanTasks org={org} tasks={draft.tasks||[]} onBusyChange={setCreating}/>}
    </Card>}
  </div>;
}
