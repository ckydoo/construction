'use client';
import {useEffect,useRef,useState} from 'react';
import Logo from './Logo';
import {MobileActionTile} from './MobileDesign';
import Overlay from './Overlay';
import {Icon,Button} from './ui';

type Item={id:string;label:string;icon:string;href:string};
const descriptions:Record<string,string>={
 'Overview':'See what needs your attention', 'Clients & quotes':'Find customers and prepare quotations',
 'Jobs & sites':'Plan work and keep job records', 'Materials & suppliers':'Manage supplies and deliveries',
 'Staff & wages':'People, time and pay', 'Safety & quality':'Keep work safe and check quality',
 'Money & invoices':'Track bills, payments and balances', 'Reports & extras':'Understand how the business is doing',
 'Specialist modules':'Tools for your type of work', 'Settings':'Your workspace, help and account'
};
/** Receives only the existing permission-filtered navigation. No new access rules. */
export default function MobileWorkspaceMenu({groups,org,name,onClose,onSignOut}:{groups:{group:string;items:Item[]}[];org:string;name:string;onClose:()=>void;onSignOut:()=>Promise<void>}){
 const panel=useRef<HTMLDivElement>(null);const [leaving,setLeaving]=useState(false);const [error,setError]=useState('');
 useEffect(()=>{
  const previous=document.activeElement as HTMLElement|null;const overflow=document.body.style.overflow;
  document.body.style.overflow='hidden';const focusTimer=setTimeout(()=>panel.current?.focus(),0);
  const key=(e:KeyboardEvent)=>{
   if(e.key==='Escape'){e.preventDefault();onClose();}
   if(e.key==='Tab'){
    const nodes=panel.current?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),[tabindex="0"]');
    if(!nodes?.length)return;const first=nodes[0],last=nodes[nodes.length-1];
    if(e.shiftKey&&(document.activeElement===first||document.activeElement===panel.current)){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&(document.activeElement===last||document.activeElement===panel.current)){e.preventDefault();first.focus();}
   }
  };
  document.addEventListener('keydown',key);return()=>{clearTimeout(focusTimer);document.body.style.overflow=overflow;document.removeEventListener('keydown',key);previous?.focus();};
 },[onClose]);
 return <Overlay kind="mobile-nav" className="mobile-workspace z-50 lg:hidden">
  <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="mobile-menu-title" className="flex h-[100dvh] flex-col bg-slate-50 outline-none dark:bg-ink-950">
   <header className="flex shrink-0 items-center justify-between border-b divider bg-white p-4 dark:bg-ink-900">
    <div><h2 id="mobile-menu-title" className="text-xl font-semibold">Explore your workspace</h2><p className="mt-1 text-sm muted">Choose what you want to do.</p></div>
    <button aria-label="Close menu" className="btn-ghost btn-icon" onClick={onClose}><Icon name="X" size={22}/></button>
   </header>
   <div className="min-h-0 flex-1 overflow-y-auto p-4 pb-8" style={{paddingBottom:'calc(24px + env(safe-area-inset-bottom, 0px))'}}>
    <div className="mobile-brand-panel mb-6"><Logo variant="lockup" light className="mb-5 h-8 w-auto max-w-full"/><p className="text-xs text-slate-300">Signed in as</p><p className="mt-1 font-semibold">{name}</p><p className="mt-2 text-xs text-slate-300">Only sections available to your role and workspace are shown.</p></div>
    {groups.map(g=><section key={g.group} className="mb-6"><h3 className="text-base font-semibold">{g.group}</h3><p className="mb-3 mt-1 text-sm muted">{descriptions[g.group]||'More tools for your work'}</p>
     <div className="grid grid-cols-2 gap-3">{g.items.map(it=><MobileActionTile key={it.id} href={`/${org}${it.href}`} onClick={onClose} icon={it.icon} label={it.label} compact/>)}</div>
    </section>)}
    <section className="rounded-2xl border divider bg-white p-4 dark:bg-ink-900"><h3 className="font-semibold">Finished for now?</h3><p className="mb-3 mt-1 text-sm muted">Sign out of MYLA on this device.</p>
     {error&&<p role="alert" className="mb-3 text-sm text-red-600">{error}</p>}
     <Button variant="outline" className="w-full" icon="LogOut" loading={leaving} onClick={async()=>{setLeaving(true);setError('');try{await onSignOut();}catch{setError('Could not sign out. Check your connection and try again.');setLeaving(false);}}}>Sign out</Button>
    </section>
   </div>
  </div>
 </Overlay>;
}
