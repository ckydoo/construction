'use client';
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import AccountOptions from './AccountOptions';
import Overlay from './Overlay';
import {Icon,Button} from './ui';

type Item={id:string;label:string;icon:string;href:string;description?:string};
/** Receives only the existing permission-filtered navigation. No new access rules. */
export default function MobileWorkspaceMenu({groups,org,name,company,onClose,onSignOut}:{groups:{group:string;items:Item[]}[];org:string;name:string;company?:string;onClose:()=>void;onSignOut:()=>Promise<void>}){
 const panel=useRef<HTMLDivElement>(null);const [leaving,setLeaving]=useState(false);const [error,setError]=useState('');
 useEffect(()=>{
  const previous=document.activeElement as HTMLElement|null;const overflow=document.body.style.overflow;
  document.body.style.overflow='hidden';const focusTimer=setTimeout(()=>panel.current?.focus(),0);
  const key=(e:KeyboardEvent)=>{
   if(e.key==='Escape'){e.preventDefault();onClose();}
   if(e.key==='Tab'){
    const nodes=panel.current?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),select,[tabindex="0"]');
    if(!nodes?.length)return;const first=nodes[0],last=nodes[nodes.length-1];
    if(e.shiftKey&&(document.activeElement===first||document.activeElement===panel.current)){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&(document.activeElement===last||document.activeElement===panel.current)){e.preventDefault();first.focus();}
   }
  };
  document.addEventListener('keydown',key);return()=>{clearTimeout(focusTimer);document.body.style.overflow=overflow;document.removeEventListener('keydown',key);previous?.focus();};
 },[onClose]);
 return <Overlay kind="mobile-nav" className="mobile-workspace z-50 lg:hidden">
  <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="mobile-menu-title" className="flex h-[100dvh] flex-col bg-slate-50 outline-none dark:bg-ink-950">
   <header className="flex shrink-0 items-start justify-between px-[18px] pb-3 pt-6">
    <div><h2 id="mobile-menu-title" className="text-2xl font-semibold tracking-tight">More</h2>{company&&<p className="mt-0.5 text-sm muted">{company}</p>}</div>
    <button aria-label="Close menu" className="btn-ghost btn-icon" onClick={onClose}><Icon name="X" size={22}/></button>
   </header>
   <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-[18px] pb-8" style={{paddingBottom:'calc(24px + env(safe-area-inset-bottom, 0px))'}}>
    {groups.map(g=><nav key={g.group} aria-label={g.group} className="card divide-y divide-slate-200 overflow-hidden dark:divide-ink-800">
     {g.items.map(it=><Link key={it.id} href={`/${org}${it.href}`} onClick={onClose} className="flex min-h-16 items-center gap-3.5 px-3.5 py-2 active:bg-slate-100 dark:active:bg-ink-800">
      <Icon name={it.icon} size={21} className="shrink-0 text-ink-600 dark:text-slate-400"/>
      <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">{it.label}</span>{it.description&&<span className="block truncate text-[13px] muted">{it.description}</span>}</span>
      <Icon name="ChevronRight" size={18} className="shrink-0 text-ink-500"/>
     </Link>)}
    </nav>)}
    <section className="card p-3.5"><p className="text-[13px] muted">Signed in as</p><p className="mb-2 text-[15px] font-semibold">{name}</p>
     <div className="-mx-2 mb-3"><AccountOptions/></div>
     {error&&<p role="alert" className="mb-3 text-sm text-red-600">{error}</p>}
     <Button variant="outline" className="w-full" icon="LogOut" loading={leaving} onClick={async()=>{setLeaving(true);setError('');try{await onSignOut();}catch{setError('Could not sign out. Check your connection and try again.');setLeaving(false);}}}>Sign out</Button>
    </section>
   </div>
  </div>
 </Overlay>;
}
