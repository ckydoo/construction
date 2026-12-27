'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { statusLabel } from '@/lib/labels';
import Link from '@/components/AppLink';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Lucide from '@/components/lucide';
import { apiGet, apiSend, orgApi } from '@/lib/client';
import { canRead, canCreate, canWrite, canCapability, isExternal, seesProfit, ROLES, navGroupsFor, resourceNavGroup } from '@/lib/catalog';
import { moduleEnabled, resourceFullyEnabled, hrefVisible } from '@/lib/module-visibility';
import {mylaResources} from '@/lib/ask-myla';
import { visibleAIModes } from '@/lib/ai-assistant';
import { aiSubscriptionAllowed } from '@/lib/ai-entitlement';
import { BRAND } from '@/lib/brand';
import { Icon, Button, Badge, Skeleton, Spinner } from './ui';
import Overlay from './Overlay';
import MobileWorkspaceMenu from './MobileWorkspaceMenu';
import Logo from './Logo';
import { useToast } from './Providers';
import { useDisplayCurrency } from './DisplayCurrencyProvider';
import AreaTabs from './AreaTabs';
import AccountOptions from './AccountOptions';
import { applyAppearance, SIDEBAR_COOKIE } from '@/lib/appearance';
import { buildMenu, findPlace, pageForPath, phoneBar } from '@/lib/workspace-menu';

type Meta = {
  org:any; config:{modules:string[];resources:string[];flags:Record<string,boolean>;limits:any;plan:string;localePack:string};
  modules:any[]; resources:any[]; roles:any[]; role:string; user:any; memberships:any[];
  users:any[]; notifications:any[]; audit:any[]; counts:Record<string,number>; companyTypes:any[]; sizes:any[];
  permissions?:any; walletEnabled?:boolean; entityId?:string|null; billing?:any;
};

const SPECIAL = [
  { id:'dashboard', label:'Home', group:'Overview', icon:'Home', href:'/dashboard', module:'dashboard' },
  { id:'my-work', label:'My work', group:'Overview', icon:'Inbox', href:'/my-work', module:'dashboard', teamOnly:true },
  { id:'ai-assistant', label:'Myla Assistant', group:'Overview', icon:'Sparkles', href:'/ai-assistant' },
  { id:'library', label:'Document library', group:'Jobs & sites', icon:'FolderOpen', href:'/library', module:'documents', resource:'documents' },
  { id:'papers', label:'Papers that expire', group:'Jobs & sites', icon:'Clock', href:'/papers', module:'documents', resource:'documents', teamOnly:true },
  { id:'three-way-match', label:'Bill checking', group:'Materials & suppliers', icon:'ClipboardCheck', href:'/three-way-match', module:'procurement', alsoModule:'finance', resource:'purchaseOrders', teamOnly:true },
  { id:'wallets', label:'Client wallets', group:'Money & invoices', icon:'CreditCard', href:'/wallets', module:'wallets', cap:'wallet.read' },
  { id:'reports', label:'Reports', group:'Reports & extras', icon:'BarChart3', href:'/reports', module:'reports' },
  { id:'profitability', label:'Job profitability', group:'Reports & extras', icon:'Gauge', href:'/profitability', module:'reports', resource:'projects', profitOnly:true },
  { id:'users', label:'Users & roles', group:'Settings', icon:'Users', href:'/users', cap:'settings.view' },
  { id:'settings', label:'Settings', group:'Settings', icon:'Settings', href:'/settings', cap:'settings.view' },
  { id:'support', label:'Help & support', group:'Settings', icon:'HelpCircle', href:'/support' },
  { id:'billing', label:'Billing & subscription', group:'Settings', icon:'CreditCard', href:'/billing', adminOnly:true },
];
export const QUICK_CREATE = ['projects','clients','employees','purchaseOrders','arInvoices','rfis','timesheets','incidents'];
// The file-first Document library replaces the raw document register in the
// sidebar; the register stays reachable from inside the library.
const HIDDEN_RESOURCE_NAV = new Set(['documents']);

export default function AppShell({children,orgSlug,userName,userEmail,role,startCollapsed=false}:{children:React.ReactNode;orgSlug:string;userName:string;userEmail:string;role:string;startCollapsed?:boolean}){
  const pathname=usePathname(); const router=useRouter(); const qc=useQueryClient(); const toast=useToast();
  const [mobileOpen,setMobileOpen]=useState(false);
  const [collapsed,setCollapsed]=useState(startCollapsed);
  const toggleSidebar=()=>{ const next=!collapsed; setCollapsed(next); setUserOpen(false); document.cookie=`${SIDEBAR_COOKIE}=${next?'collapsed':'open'}; path=/; max-age=31536000; samesite=lax`; };
  const closeMobile=useCallback(()=>setMobileOpen(false),[]);
  const [palette,setPalette]=useState(false);
  const [pq,setPq]=useState('');
  const [notifOpen,setNotifOpen]=useState(false);
  const [userOpen,setUserOpen]=useState(false);
  const [quickOpen,setQuickOpen]=useState(false);
  const quickRef=useRef<HTMLDivElement>(null);
  const notifRef=useRef<HTMLDivElement>(null);
  const userRef=useRef<HTMLDivElement>(null);
  const display=useDisplayCurrency();
  const { setWorkspaceConfig }=display;
  const { data:meta, isLoading } = useQuery<Meta>({ queryKey:['meta',orgSlug], queryFn:()=>apiGet(orgApi(orgSlug,'meta')) });

  useEffect(()=>{ const apply=()=>applyAppearance(); apply(); const device=window.matchMedia('(prefers-color-scheme: dark)'); device.addEventListener('change',apply); return ()=>device.removeEventListener('change',apply); },[]);
  useEffect(()=>{ if(meta?.org) setWorkspaceConfig(meta.org.currency, meta.org.baseCurrency||'USD'); },[meta,setWorkspaceConfig]);
  const closeMenus=useCallback(()=>{ setNotifOpen(false); setUserOpen(false); setQuickOpen(false); },[]);
  useEffect(()=>{ const h=(e:KeyboardEvent)=>{ if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setPalette(v=>!v);} if(e.key==='Escape'){closeMenus();setPalette(false);} }; window.addEventListener('keydown',h); return ()=>window.removeEventListener('keydown',h); },[closeMenus]);
  useEffect(()=>{ setMobileOpen(false); closeMenus(); },[pathname,closeMenus]);
  useEffect(()=>{
    const onPointerDown=(e:PointerEvent)=>{
      const target=e.target as Node|null;
      if(!target) return;
      if([quickRef,notifRef,userRef].some(r=>r.current?.contains(target))) return;
      closeMenus();
    };
    document.addEventListener('pointerdown',onPointerDown,true);
    return ()=>document.removeEventListener('pointerdown',onPointerDown,true);
  },[closeMenus]);

  const navGroups=useMemo(()=>{
    if(!meta) return [];
    const groups:Record<string,any[]>={};
    const role=meta.role||'ADMIN';
    const allowed=new Set(navGroupsFor(role));
    for(const s of SPECIAL){
      if(s.id==='ai-assistant' && (!aiSubscriptionAllowed(meta.billing?.status) || (!visibleAIModes(role,meta.config).length && !mylaResources(role,meta.config).length))) continue;
      // Help is for everyone, clients and subcontractors included.
      if(s.id!=='support'&&!allowed.has(s.group)) continue;
      if((s as any).module && !moduleEnabled(meta.config,(s as any).module)) continue;
      if((s as any).alsoModule && !moduleEnabled(meta.config,(s as any).alsoModule)) continue;
      if((s as any).resource && (!resourceFullyEnabled(meta.config,(s as any).resource) || !canRead(role,(s as any).resource))) continue;
      if((s as any).cap && !canCapability(role,(s as any).cap)) continue;
      if((s as any).teamOnly && isExternal(role)) continue;
      if((s as any).profitOnly && !seesProfit(role)) continue;
      if((s as any).adminOnly && !['OWNER','ADMIN'].includes(role)) continue;
      (groups[s.group] ||= []).push({...s});
    }
    for(const r of meta.resources){
      if(!allowed.has(r.group)) continue;
      if(HIDDEN_RESOURCE_NAV.has(r.id)) continue;
      if(!resourceFullyEnabled(meta.config,r.id)) continue;
      if(!canRead(role,r.id)) continue;
      (groups[r.group] ||= []).push({id:r.id,label:r.label,icon:r.icon,href:`/m/${r.id}`,group:r.group});
    }
    const order=['Overview','Clients & quotes','Jobs & sites','Materials & suppliers','Staff & wages','Safety & quality','Money & invoices','Reports & extras','Specialist modules','Settings'];
    return order.filter(g=>groups[g]?.length).map(g=>({group:g,items:groups[g]}));
  },[meta]);
  // The menu only rearranges the already permission-filtered pages; it never advertises hidden ones.
  const client=meta?.role==='CLIENT_EXTERNAL';
  const menu=useMemo(()=>{ const m=buildMenu(navGroups.flatMap(g=>g.items)); return client?{...m,main:m.main.map(a=>a.id==='clients'?{...a,label:'Your details'}:a)}:m; },[navGroups,client]);
  const here=pageForPath(pathname); const place=findPlace(menu,here.id);
  const phone=phoneBar(menu.main);
  const team=!!meta&&!isExternal(meta.role);
  const { data:work } = useQuery<any>({ queryKey:['work-items',orgSlug], queryFn:()=>apiGet(orgApi(orgSlug,'work-items')), staleTime:30_000, enabled:team&&meta?.billing?.access!==false&&menu.main.some(a=>a.id==='my-work') });
  const waiting=Number(work?.summary?.actionable||0)+Number(work?.summary?.lateInvoices||0)+Number(work?.summary?.draftInvoices||0);
  const creatable=QUICK_CREATE.filter(id=>resourceFullyEnabled(meta?.config||{modules:[],resources:[]},id)&&canCreate(meta?.role||'VIEWER',id)&&new Set(navGroupsFor(meta?.role||'VIEWER')).has(resourceNavGroup(id)||'')).flatMap(id=>meta?.resources.find(x=>x.id===id)||[]);
  const { data:search } = useQuery<any>({ queryKey:['search',orgSlug,pq], queryFn:()=>apiGet(orgApi(orgSlug,`search?q=${encodeURIComponent(pq)}`)), enabled:palette&&pq.trim().length>=2 });
  const searchResults=((search?.results||[]) as any[]).filter(r=>resourceFullyEnabled(meta?.config||{modules:[],resources:[]},r.resource)&&hrefVisible(r.href,meta?.config||{modules:[],resources:[]}));
  const unread=(meta?.notifications||[]).filter(n=>!n.read&&hrefVisible(n.href,meta?.config||{modules:[],resources:[]})).length;

  async function signOut(){ await apiSend('/api/auth/logout','POST'); qc.clear(); router.push('/login'); router.refresh(); }
  async function markRead(id?:string){ await apiSend(orgApi(orgSlug,'settings'),'PATCH',{action:'markRead',id}); qc.invalidateQueries({queryKey:['meta',orgSlug]}); }

  const person=meta?.user?.name||userName;
  const initials=person.split(' ').map((w:string)=>w[0]).slice(0,2).join('');
  const menuLink=(a:any,foot=false)=>{ const active=place?.area.id===a.id;
    return <Link key={a.id} href={`/${orgSlug}${a.href}`} data-testid={`nav-${a.id}`} aria-current={active?(pathname===`/${orgSlug}${a.href}`?'page':'true'):undefined} title={collapsed?a.label:undefined} className={`menu-link ${foot?'menu-link-foot':''} ${active?'menu-link-active':''} ${collapsed?'relative justify-center px-0':''}`}>
      <Icon name={a.icon} size={19} className={`shrink-0 ${active?'text-brand-500':''}`}/><span className={collapsed?'sr-only':'min-w-0 flex-1 truncate'}>{a.label}</span>
      {a.id==='my-work'&&waiting>0&&<span data-testid="nav-my-work-count" className={`rounded-full bg-ink-900 font-semibold tabular-nums text-white dark:bg-white dark:text-ink-900 ${collapsed?'absolute right-0 top-0.5 min-w-4 px-1 text-center text-[11px] leading-4':'px-2 py-0.5 text-xs'}`}>{collapsed&&waiting>99?'99+':waiting}<span className="sr-only"> waiting for you</span></span>}
    </Link>; };
  const sidebar=<div className={`flex h-full flex-col pb-4 pt-5 ${collapsed?'px-3':'px-3.5'}`}>
    <Link href={`/${orgSlug}/dashboard`} aria-label="Home" className={`mb-5 flex h-8 items-center ${collapsed?'justify-center':'px-3'}`}><Logo variant={collapsed?'mark':'lockup'} autoDark className={collapsed?'h-[18px] w-[39px] object-cover object-left':'h-[19px] w-auto'} title={`${BRAND.name} · ${BRAND.motto}`}/></Link>
    <nav aria-label="Main menu" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
      {isLoading&&<div className="space-y-2 px-2">{Array.from({length:8}).map((_,i)=><Skeleton key={i} className="h-9 w-full"/>)}</div>}
      {menu.main.map(a=>menuLink(a))}
    </nav>
    <div className="shrink-0 pt-3">
      <nav aria-label="Settings and help" className="space-y-0.5">{menu.foot.map(a=>menuLink(a,true))}</nav>
      <div ref={userRef} className="relative mt-2">
        <button type="button" aria-label={`Account menu for ${person}`} aria-haspopup="menu" aria-expanded={userOpen} onClick={()=>{setUserOpen(v=>!v);setNotifOpen(false);setQuickOpen(false);}} title={collapsed?person:undefined} className={`flex w-full items-center gap-3 rounded-lg py-2 text-left ${collapsed?'justify-center px-0':'px-3'} transition hover:bg-slate-100 dark:hover:bg-ink-800`}>
          <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full text-[13px] font-semibold text-white" style={{background:meta?.user?.avatarColor||'#03203F'}}>{initials}</span>
          <span className={collapsed?'hidden':'min-w-0 flex-1'}><span className="block truncate text-sm font-semibold text-ink-900 dark:text-white">{person}</span><span className="block truncate text-[13px] muted">{ROLES.find(r=>r.id===role)?.label || statusLabel(role)}</span></span>
        </button>
        {userOpen&&<div data-testid="topbar-user-panel" className="panel absolute bottom-full left-0 z-40 mb-2 w-64 p-2">
          <p className="truncate border-b divider px-2 pb-2 pt-1 text-xs muted">{meta?.user?.email||userEmail}{meta?.permissions?.scoped&&<span className="mt-1 block font-medium text-ink-700 dark:text-slate-200">You see your own jobs only</span>}</p>
          <div className="pt-1"><AccountOptions/></div>
          <button onClick={signOut} className="mt-1 flex min-h-9 w-full items-center gap-2 rounded-md px-2 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"><Icon name="LogOut" size={14}/>Sign out</button>
        </div>}
      </div>
    </div>
  </div>;

  return <div className="mobile-workspace app-canvas min-h-screen">
    {/* Sidebar desktop */}
    <aside id="workspace-sidebar" className={`app-canvas fixed inset-y-0 left-0 z-30 hidden transition-[width] duration-150 lg:block ${collapsed?'w-[68px]':'w-[248px]'}`}>{sidebar}</aside>
    {/* Sidebar mobile */}
    {mobileOpen&&<MobileWorkspaceMenu groups={[
      {group:'More of your workspace',items:phone.more.map(a=>({id:a.id,label:a.label,icon:a.icon,href:a.href,description:a.tabs.length>1?a.tabs.slice(0,3).map(t=>t.label).join(', '):a.about}))},
      {group:'Settings and help',items:menu.foot.map(a=>({id:a.id,label:a.label,icon:a.icon,href:a.href,description:a.tabs.length>1?a.tabs.map(t=>t.label).join(', '):a.about}))},
    ].filter(g=>g.items.length)} company={meta?.org?.name||''} org={orgSlug} name={meta?.user?.name||userName} onClose={closeMobile} onSignOut={signOut}/>}
    <div className={`transition-[padding] duration-150 ${collapsed?'lg:pl-[68px]':'lg:pl-[248px]'}`}>
      <header className={`workspace-header app-canvas sticky top-0 z-20 flex h-14 items-center gap-1 px-4 sm:gap-2 sm:px-6 lg:h-16 lg:pr-8 ${collapsed?'lg:pl-4':'lg:pl-8'}`}>
        <button type="button" data-testid="sidebar-toggle" aria-label={collapsed?'Expand sidebar':'Collapse sidebar'} title={collapsed?'Expand sidebar':'Collapse sidebar'} aria-expanded={!collapsed} aria-controls="workspace-sidebar" onClick={toggleSidebar} className="btn-ghost btn-icon -ml-2 hidden lg:inline-flex"><Icon name="PanelLeft" size={19}/></button>
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-ink-900 dark:text-white">{meta?.org?.name}{display.preference&&<span className="font-medium text-brand-700 dark:text-brand-300"> · amounts in {display.currency}</span>}</p>
        <button type="button" data-testid="topbar-search" aria-label="Search your workspace" title="Search (Ctrl+K)" onClick={()=>setPalette(true)} className="btn-ghost btn-icon"><Icon name="Search" size={19}/></button>
        <div className="relative" ref={notifRef}>
          <button aria-label={unread ? `Notifications (${unread} unread)` : 'Notifications'} aria-haspopup="menu" aria-expanded={notifOpen} className="btn-ghost btn-icon relative" onClick={()=>{setNotifOpen(v=>!v);setUserOpen(false);setQuickOpen(false);}}><span className="relative"><Icon name="Bell" size={19}/>{unread>0&&<span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-brand-500 ring-2 ring-white dark:ring-ink-950"/>}</span></button>
          {notifOpen&&<div data-testid="topbar-notifications-panel" className="panel fixed left-1/2 top-14 z-30 w-[min(340px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden sm:absolute sm:left-auto sm:right-0 sm:top-10 sm:translate-x-0">
            <div className="flex items-center justify-between border-b divider px-3 py-2.5"><p className="text-[13px] font-semibold">Notifications</p><button onClick={()=>markRead()} className="text-xs font-medium text-brand-700 hover:underline dark:text-brand-300">Mark all read</button></div>
            <div className="max-h-80 overflow-y-auto">{(meta?.notifications||[]).length===0?<p className="p-6 text-center text-xs muted">You're all caught up.</p>:(meta?.notifications||[]).map((n:any)=><Link key={n.id} href={n.href?`/${orgSlug}${n.href}`:'#'} onClick={()=>{markRead(n.id);setNotifOpen(false);}} className={`flex gap-3 border-b divider px-3 py-2.5 transition hover:bg-slate-50 dark:hover:bg-ink-800 ${n.read?'opacity-60':''}`}>
              <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${n.kind==='ALERT'?'bg-red-500':n.kind==='WARNING'?'bg-amber-500':n.kind==='SUCCESS'?'bg-emerald-500':'bg-sky-500'}`}/>
              <div className="min-w-0"><p className="text-xs font-semibold text-ink-800 dark:text-slate-100">{n.title}</p><p className="mt-0.5 line-clamp-2 text-xs muted">{n.body}</p></div></Link>)}</div>
          </div>}
        </div>
        {creatable.length>0&&<div className="relative" ref={quickRef}>
          <button type="button" aria-label="Create new" title="Create new" aria-haspopup="menu" aria-expanded={quickOpen} data-testid="topbar-new" className="btn-ghost btn-icon" onClick={()=>{setQuickOpen(v=>!v);setNotifOpen(false);setUserOpen(false);}}><Icon name="Plus" size={21}/></button>
          {quickOpen&&<div data-testid="topbar-quick-panel" className="panel absolute right-0 top-full z-30 mt-2 w-60 p-2">
            {creatable.map(r=><Link key={r.id} href={`/${orgSlug}/m/${r.id}?new=1`} onClick={()=>setQuickOpen(false)} className="flex min-h-10 items-center gap-2.5 rounded-md px-2 text-[13px] font-medium text-ink-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-ink-800"><Icon name={r.icon} size={16}/>{r.singular}</Link>)}
          </div>}
        </div>}
      </header>
      {/* Always starts beside the sidebar: centring it left a wide empty strip on large screens. */}
      <main className={`mobile-main px-4 py-5 sm:px-6 lg:pb-8 lg:pr-8 lg:pt-5 ${collapsed?'lg:pl-4':'lg:pl-8'}`}>
        {meta?.billing?.enabled && pathname!==`/${orgSlug}/billing` && (meta.billing.needsPayment||meta.billing.readOnly||meta.billing.status==='trialing')&&
          <div className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs ${meta.billing.needsPayment?'border-red-200 bg-red-50 text-red-800 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200':meta.billing.readOnly?'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200':'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-500/20 dark:bg-sky-500/10 dark:text-sky-200'}`}>
            <span className="font-medium">{meta.billing.needsPayment?'Payment needed — your data is safe, but editing is paused.':meta.billing.readOnly?'Payment overdue — editing is paused until your account is up to date.':`Free trial active — no charge until ${meta.billing.trialEndsAt?new Date(meta.billing.trialEndsAt).toLocaleDateString('en-GB'):'trial end'}.`}</span>
            {['OWNER','ADMIN'].includes(meta?.role||'')&&<Link href={`/${orgSlug}/billing`} className="font-semibold underline">Open billing</Link>}
          </div>}
        {place&&!here.detail&&place.area.tabs.length>1?<><AreaTabs org={orgSlug} area={place.area} tab={place.tab} pageId={here.id} showAbout={team}/><div className="area-page">{children}</div></>:children}
      </main>
      {/* Thumb-friendly destinations, with every other link under More. */}
      <nav aria-label="Mobile navigation" className="mobile-bottom-nav app-canvas fixed inset-x-0 bottom-0 z-20 flex items-stretch justify-around lg:hidden">
        {phone.bar.map(a=>{
          const active=place?.area.id===a.id;
          return <Link key={a.id} href={`/${orgSlug}${a.href}`} aria-current={active?'true':undefined} className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 py-2 text-xs ${active?'font-semibold text-ink-900 dark:text-white':'font-medium muted'}`}><span className={`relative ${active?'text-brand-700 dark:text-brand-300':''}`}><Icon name={a.icon} size={22}/>{a.id==='my-work'&&waiting>0&&<span className="absolute -right-3 -top-1.5 min-w-4 rounded-full bg-ink-900 px-1 text-center text-[11px] font-semibold leading-4 text-white dark:bg-white dark:text-ink-900">{waiting>99?'99+':waiting}</span>}</span>{a.label}</Link>;
        })}
        {(()=>{const inMore=!!place&&!phone.bar.some(a=>a.id===place.area.id);return <button aria-label="More sections" aria-expanded={mobileOpen} onClick={()=>setMobileOpen(true)} className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 py-2 text-xs ${inMore?'font-semibold text-ink-900 dark:text-white':'font-medium muted'}`}><Icon name="MoreHorizontal" size={22} className={inMore?'text-brand-700 dark:text-brand-300':''}/>More</button>;})()}
      </nav>
    </div>
    {/* Command palette */}
    {palette&&<Overlay kind="command-palette" className="z-[70] flex items-start justify-center p-4 pt-[12vh]">
      <div className="absolute inset-0 bg-ink-950/50" onClick={()=>setPalette(false)}/>
      <div className="card relative w-full max-w-xl overflow-hidden rounded-xl shadow-panel">
        <div className="flex items-center gap-3 border-b divider px-4 py-3"><Lucide.Search size={18} className="text-slate-400"/><input autoFocus value={pq} onChange={e=>setPq(e.target.value)} placeholder="Search jobs, clients, invoices, site queries…" className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-slate-400"/><kbd className="rounded border divider px-1.5 py-0.5 text-xs muted">ESC</kbd></div>
        <div className="max-h-[55vh] overflow-y-auto p-2">
          {pq.trim().length<2&&<><p className="px-2 py-1.5 text-xs font-semibold uppercase tracking-wider muted">Jump to</p>{navGroups.flatMap(g=>g.items).slice(0,9).map((it:any)=><Link key={it.id} href={`/${orgSlug}${it.href}`} onClick={()=>setPalette(false)} className="flex items-center gap-3 rounded-md px-3 py-2.5 text-[13px] hover:bg-slate-100 dark:hover:bg-ink-800"><Icon name={it.icon} size={16} className="text-slate-400"/><span className="flex-1">{it.label}</span><span className="text-xs muted">{it.group}</span></Link>)}</>}
          {pq.trim().length>=2&&<>{!search?<div className="flex justify-center py-8"><Spinner/></div>:searchResults.length===0?<p className="py-8 text-center text-xs muted">No records match “{pq}”</p>:<><p className="px-2 py-1.5 text-xs font-semibold uppercase tracking-wider muted">{searchResults.length} results</p>{searchResults.map((r:any)=><Link key={r.id} href={`/${orgSlug}${r.href}`} onClick={()=>setPalette(false)} className="flex items-center gap-3 rounded-md px-3 py-2.5 hover:bg-slate-100 dark:hover:bg-ink-800"><Icon name={meta?.resources.find(x=>x.id===r.resource)?.icon||'FileText'} size={16} className="text-slate-400"/><div className="min-w-0 flex-1"><p className="truncate text-[13px] font-medium">{r.title}</p><p className="text-xs muted">{r.resourceLabel} · {r.number}</p></div>{r.status&&<Badge tone="slate">{statusLabel(r.status)}</Badge>}</Link>)}</>}</>}
        </div>
        <div className="flex items-center justify-between border-t divider bg-slate-50 px-4 py-2 text-xs muted dark:bg-ink-950/40"><span>⌘K to toggle · Enter to open</span><span/></div>
      </div>
    </Overlay>}
  </div>;
}
