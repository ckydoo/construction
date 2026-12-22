'use client';
import {useEffect,useState} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {ConfirmDialog,Icon} from './ui';
import {apiGet,orgApi} from '@/lib/client';
import type {MylaChatSummary} from '@/lib/ask-myla';

export const chatsKey=(org:string)=>['myla-chats',org];
const DAY=86400000;
/** Groups by calendar day in the reader's own time zone. */
function period(iso:string){
  const start=new Date();start.setHours(0,0,0,0);
  const ago=start.getTime()-new Date(iso).getTime();
  return ago<=0?'Today':ago<=DAY?'Yesterday':ago<=7*DAY?'Previous 7 days':ago<=30*DAY?'Previous 30 days':'Older';
}
async function send(url:string,method:string,body?:unknown){
  const r=await fetch(url,{method,headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  if(!r.ok)throw new Error((await r.json().catch(()=>null))?.error||'The change was not saved. Please try again.');
}
export default function MylaChatHistory({org,current,onOpen,onNew,tools,onDeleted}:{org:string;current:string|null;onOpen:(id:string)=>void;onNew:()=>void;tools:{label:string;open:()=>void}[];onDeleted:(id:string)=>void}){
  const qc=useQueryClient();
  const {data,error,isLoading,refetch}=useQuery<{chats:MylaChatSummary[]}>({queryKey:chatsKey(org),queryFn:()=>apiGet(orgApi(org,'ai/chats')),retry:1});
  const [find,setFind]=useState(''),[menu,setMenu]=useState<string|null>(null),[editing,setEditing]=useState<{id:string;title:string}|null>(null),[removing,setRemoving]=useState<MylaChatSummary|null>(null);
  
  const set=(change:(c:MylaChatSummary[])=>MylaChatSummary[])=>qc.setQueryData<{chats:MylaChatSummary[]}>(chatsKey(org),d=>d&&{chats:change(d.chats)});
  const rename=useMutation({mutationFn:({id,title}:{id:string;title:string})=>send(orgApi(org,`ai/chats/${id}`),'PATCH',{title}),onSuccess:(_,{id,title})=>{set(c=>c.map(x=>x.id===id?{...x,title}:x));setEditing(null);}});
  const remove=useMutation({mutationFn:(id:string)=>send(orgApi(org,`ai/chats/${id}`),'DELETE'),onSuccess:(_,id)=>{set(c=>c.filter(x=>x.id!==id));qc.removeQueries({queryKey:['myla-chat',org,id]});setRemoving(null);onDeleted(id);}});
  useEffect(()=>{
    if(!menu)return;
    const away=(e:Event)=>{if(e instanceof KeyboardEvent?e.key==='Escape':!(e.target as Element).closest?.('[data-chat-menu]'))setMenu(null);};
    document.addEventListener('pointerdown',away);document.addEventListener('keydown',away);
    return()=>{document.removeEventListener('pointerdown',away);document.removeEventListener('keydown',away);};
  },[menu]);
  const chats=(data?.chats||[]).filter(c=>c.title.toLowerCase().includes(find.trim().toLowerCase()));
  const groups=chats.reduce<[string,MylaChatSummary[]][]>((g,c)=>{const p=period(c.updatedAt),last=g[g.length-1];if(last?.[0]===p)last[1].push(c);else g.push([p,[c]]);return g;},[]);
  const top='flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium text-ink-900 transition hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 dark:text-white dark:hover:bg-ink-800';
  function save(){const title=editing?.title.replace(/\s+/g,' ').trim();if(!editing||rename.isPending)return;if(!title||title===data?.chats.find(c=>c.id===editing.id)?.title)return setEditing(null);rename.mutate({id:editing.id,title});}
  return <nav aria-label="Chat history" className="flex h-full min-h-0 flex-col">
    <div className="space-y-0.5"><button type="button" className={top} onClick={onNew}><Icon name="SquarePen" size={17}/>New chat</button>
      {tools.map(t=><button key={t.label} type="button" className={top} onClick={t.open}><Icon name="FileText" size={17}/>{t.label}</button>)}</div>
    {(data?.chats.length||0)>5&&<label className="mt-3 flex items-center gap-2 rounded-lg bg-slate-100 px-3 focus-within:outline focus-within:outline-2 focus-within:outline-brand-500 dark:bg-ink-800"><Icon name="Search" size={16} className="shrink-0 muted"/><span className="sr-only">Search chats</span><input type="search" value={find} onChange={e=>setFind(e.target.value)} placeholder="Search chats" className="h-10 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-slate-500 lg:text-sm dark:placeholder:text-slate-400"/></label>}
    <div className="mt-3 min-h-0 flex-1 overflow-y-auto pb-4">
      {isLoading&&<p role="status" className="px-3 py-2 text-sm muted">Loading chats…</p>}
      {error&&<div className="space-y-2 px-3 py-2 text-sm"><p role="alert" className="muted">Chat history is unavailable. You can still ask questions.</p><button type="button" className="font-semibold text-brand-800 hover:underline dark:text-brand-300" onClick={()=>void refetch()}>Try again</button></div>}
      {data&&!chats.length&&<p className="px-3 py-2 text-sm muted">{find?'No chats match your search.':'Your chats are saved here. Only you can see them.'}</p>}
      {groups.map(([label,items])=><section key={label} className="mb-3"><h2 className="px-3 pb-1 pt-2 text-xs font-medium muted">{label}</h2><ul className="space-y-0.5">{items.map((c,i)=><li key={c.id} className="group relative">
        {editing?.id===c.id?<form onSubmit={e=>{e.preventDefault();save();}} className="px-1"><label className="sr-only" htmlFor={`chat-${c.id}`}>Chat name</label><input id={`chat-${c.id}`} autoFocus maxLength={120} className="input !h-10 !min-h-0 text-sm" value={editing.title} disabled={rename.isPending} onFocus={e=>e.target.select()} onChange={e=>setEditing({...editing,title:e.target.value})} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();setEditing(null);}}} onBlur={()=>{if(!rename.isError)save();}}/>{rename.isError&&<p role="alert" className="px-2 pt-1 text-xs text-red-700 dark:text-red-300">{rename.error.message}</p>}</form>
        :<><button type="button" aria-current={current===c.id?'page':undefined} title={c.title} onClick={()=>onOpen(c.id)} className={`block min-h-11 w-full truncate rounded-lg pl-3 pr-11 text-left text-sm transition hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 dark:hover:bg-ink-800 lg:min-h-9 ${current===c.id?'bg-slate-100 font-medium text-ink-900 dark:bg-ink-800 dark:text-white':''}`}>{c.title}</button>
          <div data-chat-menu={menu===c.id||undefined} className="absolute right-0.5 top-0"><button type="button" aria-label={`Options for ${c.title}`} aria-expanded={menu===c.id} onClick={()=>setMenu(menu===c.id?null:c.id)} className={`flex h-11 w-10 items-center justify-center rounded-lg muted hover:text-ink-900 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 dark:hover:text-white lg:h-9 ${current===c.id||menu===c.id?'':'lg:opacity-0 lg:group-hover:opacity-100'}`}><Icon name="MoreHorizontal" size={17}/></button>
          {menu===c.id&&<div className={`panel absolute right-0 z-10 w-40 p-1.5 ${items.length>3&&i>=items.length-2?'bottom-full':'top-full'}`}>
            <button type="button" className={top} onClick={()=>{setMenu(null);rename.reset();setEditing({id:c.id,title:c.title});}}><Icon name="Pencil" size={16}/>Rename</button>
            <button type="button" className={`${top} !text-red-700 dark:!text-red-300`} onClick={()=>{setMenu(null);remove.reset();setRemoving(c);}}><Icon name="Trash2" size={16}/>Delete</button></div>}</div></>}
      </li>)}</ul></section>)}
    </div>
    <ConfirmDialog open={!!removing} title="Delete this chat?" description={remove.isError?remove.error.message:`“${removing?.title}” will be permanently deleted. Your records are not affected.`} confirmLabel="Delete chat" loading={remove.isPending} onClose={()=>{if(!remove.isPending)setRemoving(null);}} onConfirm={()=>removing&&remove.mutate(removing.id)}/>
  </nav>;
}
