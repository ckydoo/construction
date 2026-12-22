'use client';
import { useState } from 'react';
import { actionLabel, statusLabel } from '@/lib/labels';
import { RESOURCE_MAP } from '@/lib/resources';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { canRead, isExternal, canWrite } from '@/lib/catalog';
import { apiGet, orgApi } from '@/lib/client';
import { num, ago, pct, money } from '@/lib/format';
import { resourceFullyEnabled, moduleEnabled, hrefVisible, auditResourceVisible } from '@/lib/module-visibility';
import { Button, Card, CardHead, Icon, Badge, Skeleton, EmptyState, ProgressBar, TableSkeleton } from '@/components/ui';
import { BarChart, DonutChart } from '@/components/Charts';
import EmailVerificationReminder from '@/components/EmailVerificationReminder';
import QuickstartCard from '@/components/QuickstartCard';
import { useDisplayCurrency, useDisplayMoney } from '@/components/DisplayCurrencyProvider';
import {MobileActionTile} from '@/components/MobileDesign';
import { usePlatformPublic } from '@/lib/use-platform-public';
import { activityText } from '@/lib/activity-text';

const resourceName=(id?:string)=>id?(RESOURCE_MAP[id]?.label||statusLabel(id[0].toUpperCase()+id.slice(1))):'Company';

type OV = { kpis:Record<string,number>; wallets:{clientId:string;clientName:string;balance:number;currency:string}[]; projects:any[]; revenueSeries:{label:string;value:number}[]; costBreakdown:{label:string;value:number}[]; attention:any[]; notifications:any[]; audit:any[]; counts:Record<string,number>; currency:string };

// Cells grow to fill their row, so any number of figures leaves no blank space.
const KPI_CELL='min-w-0 flex-1 basis-[calc(50%-1px)] bg-white p-4 sm:basis-[calc(33%-1px)] xl:basis-0 dark:bg-ink-900';

function Kpi({label,value,sub,loading}:{label:string;value:string;sub?:string;loading?:boolean}){
  if(loading) return <div className={KPI_CELL}><Skeleton className="mb-3 h-3 w-1/3"/><Skeleton className="mb-2 h-6 w-1/2"/><Skeleton className="h-3 w-2/3"/></div>;
  return <div className={KPI_CELL}>
    <p className="text-xs font-semibold uppercase tracking-wide muted">{label}</p>
    <p className="mt-1.5 truncate text-[20px] font-semibold tabular-nums tracking-tight text-ink-900 dark:text-white">{value}</p>
    {sub&&<p className="caption mt-0.5">{sub}</p>}
  </div>;
}

export default function DashboardPage(){
  const formatMoney=useDisplayMoney(); const display=useDisplayCurrency();
  const {org}=useParams<{org:string}>(); const {demo}=usePlatformPublic();
  const [period,setPeriod]=useState<'3'|'6'>('6');
  const {data:meta,error:metaError,refetch:reloadMeta}:any=useQuery({queryKey:['meta',org],queryFn:()=>apiGet(orgApi(org,'meta')),staleTime:30_000});
  const dashboardDataAllowed=!!meta && meta.billing?.access!==false;
  const {data,isLoading,isFetching,refetch}=useQuery<OV>({queryKey:['overview',org],staleTime:0,refetchOnMount:'always',queryFn:()=>apiGet(orgApi(org,'overview')),enabled:dashboardDataAllowed});
  const config=meta?.config||{modules:[],resources:[]};
  const on=(id:string)=>resourceFullyEnabled(config,id);
  const mod=(id:string)=>moduleEnabled(config,id);
  // The API already leaves out what a role may not read. Hide those figures too:
  // a site supervisor should not be told the company has invoiced nothing.
  const role=meta?.role||'';
  const showFinance=mod('finance')&&canRead(role,'arInvoices');
  const showWallets=mod('wallets')&&canRead(role,'arInvoices');
  // Starter workspaces do not have procurement/ordering switched on. Asking for
  // three-way match data before those sections exist produces a forbidden 403
  // and a noisy console error on an otherwise clean first-run dashboard.
  const outside=isExternal(role);
  const showProfitability=!outside&&mod('reports')&&on('projects');
  const showThreeWay=!outside&&mod('procurement')&&mod('finance')&&on('purchaseOrders')&&on('apBills')&&canRead(role,'purchaseOrders')&&canRead(role,'apBills');
  const {data:workQueue}:any=useQuery({queryKey:['work-items',org],queryFn:()=>apiGet(orgApi(org,'work-items')),staleTime:30_000,enabled:dashboardDataAllowed&&mod('dashboard')});
  const {data:profitability}:any=useQuery({queryKey:['profitability',org],queryFn:()=>apiGet(orgApi(org,'profitability')),staleTime:60_000,enabled:dashboardDataAllowed&&showProfitability});
  const {data:threeWay}:any=useQuery({queryKey:['three-way-match',org],queryFn:()=>apiGet(orgApi(org,'three-way-match')),staleTime:60_000,enabled:dashboardDataAllowed&&showThreeWay});
  const showJobs=on('projects')||on('estimates');
  const k=data?.kpis; const series=(data?.revenueSeries||[]).slice(-Number(period));
  const totalRecords=Object.entries(data?.counts||{}).filter(([k])=>on(k)).reduce((a,[,b])=>a+Number(b||0),0);
  const base=data?.currency||'USD';
  const glance=[['Staff','employees'],['Jobs','projects'],['Clients','clients'],['Plant','equipment'],['Invoices','arInvoices'],['Time sheets','timesheets'],['Site queries','rfis'],['Incidents','incidents']].filter(([,key])=>on(key));
  const attention=(data?.attention||[]).filter((a:any)=>hrefVisible(a.href,config));
  const audit=(data?.audit||[]).filter((a:any)=>auditResourceVisible(a.resource,config));
  const attentionCount=attention.filter((a:any)=>a.kind!=='All clear').length;
  // Clients and subcontractors read this page from their own side.
  const client=role==='CLIENT_EXTERNAL';
  const jobLabel=client?'Your jobs':outside?'Jobs you are on':'Jobs running';
  const empty=!isLoading&&!!data&&totalRecords===0;
  const projects=(data?.projects||[]).filter(()=>on('projects'));
  if(metaError)return <div className="space-y-4"><h1 className="heading">Dashboard</h1><Card className="p-5"><p role="alert">Workspace access could not be loaded. Please try again.</p><Button onClick={()=>reloadMeta()}>Retry</Button></Card></div>;
  if(!meta)return <div className="space-y-4"><h1 className="heading">Dashboard</h1><p className="muted">Loading workspace access…</p></div>;
  if(!dashboardDataAllowed)return <div className="space-y-4"><h1 className="heading">Dashboard</h1><Card className="p-5 space-y-3"><h2 className="font-semibold">Your workspace is ready</h2><p className="text-sm muted">Workspace data and editing are unavailable until subscription access is active. Your data has not been deleted.</p>{['OWNER','ADMIN'].includes(meta.role)?<Link className="btn-primary btn-md" href={`/${org}/billing`}>Review subscription</Link>:<p className="text-sm muted">Ask your company Owner or Admin to review the subscription.</p>}</Card></div>;
  return <div className="space-y-4">
    <EmailVerificationReminder userId={meta?.user?.id} email={meta?.user?.email} emailVerified={meta?.user?.emailVerified}/>
    {meta?.user?.temporaryPassword&&<Card className="p-4"><p className="text-sm font-semibold">Change your temporary password</p><p className="mt-1 text-xs muted">Choose a private password when you can.</p><Link className="mt-2 inline-block text-sm text-brand-700 underline" href={`/accept-invite/password?next=${encodeURIComponent(`/${org}/dashboard`)}`}>Change password</Link></Card>}
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="heading">{outside?`Welcome${meta?.user?.name?`, ${String(meta.user.name).split(' ')[0]}`:''}`:'Dashboard'}</h1>{outside&&<p className="caption mt-1">Your work with {meta?.org?.name}</p>}{display.preference&&<p className="caption mt-1">Viewing money in <span className="font-semibold text-brand-700 dark:text-brand-300">{display.currency}</span>; reports stay in {base}</p>}</div>
      <div className="flex items-center gap-2">{showFinance&&!empty&&<div aria-label="Months shown" role="group" className="flex rounded-md border divider bg-white p-0.5 dark:bg-ink-900">{(['3','6'] as const).map(p=><button key={p} onClick={()=>setPeriod(p)} className={`rounded px-2.5 py-1 text-xs font-medium ${period===p?'bg-slate-100 text-ink-900 dark:bg-ink-800 dark:text-white':'muted'}`}>{p} months</button>)}</div>}
        <Button variant="ghost" size="icon" title="Refresh" onClick={()=>refetch()}><Icon name="RefreshCw" size={16} className={isFetching?'animate-spin':''}/></Button>
        {on('projects')&&canWrite(role,'projects')&&<Link href={`/${org}/m/projects?new=1`}><Button variant="primary" size="sm" icon="Plus">New job</Button></Link>}</div>
    </div>
    <nav aria-label="Everyday work" className="grid grid-cols-3 gap-3 lg:hidden">
      {[{id:'projects',label:'Your jobs',icon:'HardHat'},{id:'estimates',label:'Quotations',icon:'FileText'},{id:'timesheets',label:'Log time',icon:'Clock'}].filter(item=>on(item.id)&&!!meta?.role&&canRead(meta.role,item.id)).map(item=><MobileActionTile key={item.id} href={`/${org}/m/${item.id}`} label={item.label} icon={item.icon} compact/>)}
    </nav>
    <QuickstartCard org={org} counts={data?.counts||null} config={config} role={role}/>
    {workQueue&&!empty&&(!outside||workQueue.summary.actionable>0)&&<Card className="flex flex-wrap items-center gap-3 border-brand-200 bg-brand-50/60 p-3.5 dark:border-brand-500/20 dark:bg-brand-500/5">
      <span data-testid="dashboard-my-work" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-white text-brand-700 shadow-sm dark:bg-ink-900 dark:text-brand-300"><Icon name="Inbox" size={18}/></span>
      <div className="min-w-0 flex-1 basis-[220px]"><p className="text-sm font-semibold text-ink-900 dark:text-white">{workQueue.summary.total ? `${num(workQueue.summary.total)} item${workQueue.summary.total===1?' needs':'s need'} a decision` : 'You are all caught up'}</p>
        <p className="mt-0.5 text-xs muted">{workQueue.summary.actionable} waiting on you · {workQueue.summary.overdue} late</p></div>
      <Link href={`/${org}/my-work`} className="btn-primary btn-sm inline-flex items-center gap-1.5"><Icon name="ArrowRight" size={15}/>Open My work</Link>
    </Card>}
    {showProfitability&&profitability&&profitability.summary.projectCount>0&&<Card className="flex flex-wrap items-center gap-3 p-3.5">
      <span data-testid="dashboard-profitability" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border divider text-ink-500 dark:bg-ink-800 dark:text-slate-300"><Icon name="Gauge" size={18}/></span>
      <div className="min-w-0 flex-1 basis-[220px]"><p className="text-sm font-semibold text-ink-900 dark:text-white">Forecast margin {money(profitability.summary.forecastMargin, profitability.base, true)} across {num(profitability.summary.projectCount)} job{profitability.summary.projectCount===1?'':'s'}</p>
        <p className="mt-0.5 text-xs muted">{pct(profitability.summary.marginPct)} of contract value · {num(profitability.summary.atRisk)} at risk · {num(profitability.summary.watch)} to watch</p></div>
      <Link href={`/${org}/profitability`} className="btn-outline btn-sm inline-flex items-center gap-1.5"><Icon name="TrendingUp" size={15}/>Open job profitability</Link>
    </Card>}
    {showThreeWay&&threeWay&&threeWay.summary.orders>0&&<Card className="flex flex-wrap items-center gap-3 p-3.5">
      <span data-testid="dashboard-three-way-match" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border divider text-ink-500 dark:bg-ink-800 dark:text-slate-300"><Icon name="ClipboardCheck" size={18}/></span>
      <div className="min-w-0 flex-1 basis-[220px]"><p className="text-sm font-semibold text-ink-900 dark:text-white">{num(threeWay.summary.blocked)} payment hold{threeWay.summary.blocked===1?'':'s'} · {num(threeWay.summary.review)} order{threeWay.summary.review===1?'':'s'} to review</p>
        <p className="mt-0.5 text-xs muted">{num(threeWay.summary.matched)} matched · {num(threeWay.summary.orphanBills)} bills without a PO · {num(threeWay.summary.orphanReceipts)} deliveries without a PO</p></div>
      <Link href={`/${org}/three-way-match`} className="btn-outline btn-sm inline-flex items-center gap-1.5"><Icon name="ClipboardCheck" size={15}/>Open three-way match</Link>
    </Card>}
    {empty&&(demo||!canWrite(role,'clients'))&&<Card><EmptyState icon="Database" title="Nothing here yet" description={demo?'Load demo data to look around, or start by adding your first client and job.':canWrite(role,'clients')?'Start by adding your first client and job.':'Jobs and records shared with you will appear here.'} action={demo?<Link href={`/${org}/settings?tab=data`}><Button variant="primary" icon="Database">Load demo data</Button></Link>:on('clients')&&canWrite(role,'clients')?<Link href={`/${org}/m/clients?new=1`}><Button variant="primary" icon="Plus">Add your first client</Button></Link>:undefined}/></Card>}
    {!empty&&<>
    {(on('projects')||showJobs||showFinance||showWallets)&&<Card className="overflow-hidden">
      <div className="flex flex-wrap gap-px bg-slate-200 dark:bg-ink-800">
        {on('projects')&&<Kpi loading={isLoading} label={jobLabel} value={num(k?.activeProjects)} sub={k?.pipelineProjects?`${num(k.pipelineProjects)} being priced or planned`:undefined}/>}
        {showJobs&&client&&<Kpi loading={isLoading} label="Value of your jobs" value={formatMoney(k?.contractValue,base,true)}/>}
        {showJobs&&!outside&&<Kpi loading={isLoading} label="Value of jobs" value={formatMoney(k?.contractValue,base,true)} sub={`${formatMoney(k?.awardedQuotesValue,base,true)} won · ${formatMoney((k?.pipelineValue ?? 0) + (k?.openQuotesValue ?? 0),base,true)} still being quoted`}/>}
        {showFinance&&<Kpi loading={isLoading} label={client?'Invoiced to you':'Invoiced to date'} value={formatMoney(k?.billed,base,true)} sub={client?`${formatMoney(k?.received,base,true)} paid so far`:`${formatMoney(k?.certifiedValue,base,true)} certified for payment`}/>}
        {showFinance&&<Kpi loading={isLoading} label={client?'Still to pay':'Money owed to you'} value={formatMoney(k?.outstanding,base,true)} sub={client?'On invoices sent to you':`${formatMoney(k?.payables,base,true)} you owe suppliers`}/>}
        {showWallets&&<Kpi loading={isLoading} label={client?'Paid in advance':'Client money in hand'} value={formatMoney(k?.walletBalance,base,true)} sub={`${formatMoney(k?.walletFunded,base,true)} set aside for jobs`}/>}
      </div>
    </Card>}
    {!isLoading&&!outside&&showWallets&&(data?.wallets||[]).length>0&&<Card className="overflow-hidden"><CardHead title="Client wallets" subtitle="Money each client has paid in advance · every movement recorded" action={<Link href={`/${org}/wallets`} className="text-xs font-medium text-brand-700 hover:underline dark:text-brand-300">Manage wallets →</Link>}/>
      <div className="flex flex-wrap gap-px bg-slate-200 dark:bg-ink-800">{(data?.wallets||[]).slice(0,6).map(w=><Link key={w.clientId} href={`/${org}/wallets?client=${encodeURIComponent(w.clientId)}`} className="flex min-w-0 flex-1 basis-full items-center gap-3 bg-white px-4 py-2.5 transition sm:basis-[45%] lg:basis-[30%] hover:bg-slate-50 dark:bg-ink-900 dark:hover:bg-ink-800/60">
        <Icon name="Wallet" size={15} className="shrink-0 text-ink-400"/>
        <div className="min-w-0 flex-1"><p className="truncate text-xs font-medium">{w.clientName}</p><p className="text-xs muted">Ready to put on jobs</p></div>
        <span className="shrink-0 text-[13px] font-semibold tabular-nums">{formatMoney(w.balance,w.currency)}</span></Link>)}</div></Card>}
    {(showFinance||(on('projects')&&!outside))&&<div className="grid gap-4 lg:grid-cols-3">
      {showFinance&&<Card className={`${on('projects')&&!outside?'lg:col-span-2':'lg:col-span-3'} overflow-hidden`}><CardHead title={client?'Invoices sent to you':'Money billed'} subtitle={`Last ${period} months`} action={<Badge tone="green">{formatMoney(k?.billed,base,true)} total</Badge>}/>
        <div className="p-4 text-ink-500 dark:text-slate-400">{isLoading?<Skeleton className="h-[180px]"/>:series.some(m=>m.value>0)?<BarChart data={series} height={180} currency={base} personal/>:<EmptyState compact icon="BarChart3" title={client?"No invoices sent to you in this period":"No invoices sent in this period"} description={client?undefined:"Draft invoices are not counted until you issue them."}/>}</div></Card>}
      {on('projects')&&!outside&&<Card className={`${showFinance?'':'lg:col-span-3'} overflow-hidden`}><CardHead title="Where the money went" subtitle="Actual cost of your jobs so far"/>
        <div className="p-4">{isLoading?<div className="space-y-3">{Array.from({length:5}).map((_,i)=><Skeleton key={i} className="h-5"/>)}</div>:data?.costBreakdown?.length?<DonutChart data={data.costBreakdown} size={148} currency={base} personal/>:<EmptyState compact icon="PieChart" title="No job costs yet"/>}</div></Card>}
    </div>}
    <div className="grid gap-4 lg:grid-cols-3">
      {on('projects')&&<Card className="lg:col-span-2 overflow-hidden"><CardHead title="How your jobs are doing" subtitle={`${projects.length} ${projects.length===1?'job':'jobs'} running · ${pct(k?.progress)} average progress`} action={<Link href={`/${org}/m/projects`} className="text-xs font-medium text-brand-700 hover:underline dark:text-brand-300">View all →</Link>}/>
        {isLoading?<TableSkeleton rows={4} cols={3}/>:projects.length?<div className="divide-y divider">{projects.map(p=><Link key={p.id} href={`/${org}/projects/${p.id}`} className="flex flex-wrap items-center gap-4 px-4 py-2.5 transition hover:bg-slate-50 dark:hover:bg-ink-800/60">
          <span className={`h-2 w-2 shrink-0 rounded-sm ${p.health==='ON_TRACK'?'bg-emerald-500':'bg-amber-500'}`}/>
          <div className="min-w-[190px] flex-1"><p className="truncate text-[13px] font-medium text-ink-900 dark:text-white">{p.name}</p><p className="text-xs muted">{p.type} · {p.location}</p></div>
          <div className="w-32"><div className="mb-1 flex justify-between text-xs muted"><span>Progress</span><span className="font-semibold text-ink-700 dark:text-slate-200">{p.progress}%</span></div><ProgressBar value={p.progress} tone={p.health==='ON_TRACK'?'brand':'amber'}/></div>
          <div className="hidden w-28 text-right sm:block"><p className="text-[13px] font-semibold tabular-nums">{formatMoney(p.contractValue,p.currency||base,true)}</p><p className="text-xs muted">contract</p></div>
          <Icon name="ChevronRight" size={15} className="text-slate-300"/></Link>)}</div>:<EmptyState compact icon="HardHat" title="No jobs running"/>}</Card>}
      <Card className={`${on('projects')?'':'lg:col-span-3'} overflow-hidden`}><CardHead title="Needs your attention" subtitle="From today's records" action={attentionCount>0?<Badge tone="amber">{attentionCount} {attentionCount===1?'item':'items'}</Badge>:undefined}/>
        {isLoading?<div className="space-y-3 p-4">{Array.from({length:4}).map((_,i)=><Skeleton key={i} className="h-12"/>)}</div>:<div className="divide-y divider">{attention.slice(0,6).map((a:any,i)=><Link key={i} href={`/${org}${a.href}`} className="flex items-start gap-3 px-4 py-2.5 transition hover:bg-slate-50 dark:hover:bg-ink-800/60">
          <span className={`mt-1 h-2 w-2 shrink-0 rounded-sm ${a.tone==='red'?'bg-red-500':a.tone==='amber'?'bg-amber-500':a.tone==='green'?'bg-emerald-500':'bg-sky-500'}`}/>
          <div className="min-w-0 flex-1"><p className="text-xs font-semibold text-ink-800 dark:text-slate-100">{a.title}</p><p className="mt-0.5 line-clamp-2 text-xs muted">{a.detail}</p></div><span className="text-xs font-semibold uppercase tracking-wide muted">{a.kind}</span></Link>)}</div>}</Card>
    </div>
    {!outside&&<div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2 overflow-hidden"><CardHead title="Recent activity" subtitle="What changed and who did it"/>
        {isLoading?<TableSkeleton rows={5} cols={2}/>:!audit.length?<EmptyState compact icon="Clock" title="No activity yet" description="Changes you and your team make will show here."/>:<div className="divide-y divider">{audit.slice(0,7).map((a:any)=><div key={a.id} className="flex items-start gap-3 px-4 py-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-100 text-xs font-semibold text-ink-600 dark:bg-ink-800 dark:text-slate-300">{a.actor.split(' ').map((w:string)=>w[0]).slice(0,2).join('')}</span>
          <div className="min-w-0 flex-1"><p className="text-xs text-ink-800 dark:text-slate-200"><span className="font-semibold">{a.actor}</span> · {activityText(a.detail)}</p><p className="mt-0.5 text-xs muted">{resourceName(a.resource)} · {ago(a.createdAt)}</p></div>
          <Badge tone={a.action==='DELETE'?'red':'slate'}>{actionLabel(a.action)}</Badge></div>)}</div>}</Card>
      <Card className="overflow-hidden"><CardHead title="At a glance" subtitle="What you have on record"/>
        <div className="grid grid-cols-2 gap-x-6 gap-y-3 p-4 sm:grid-cols-3">{isLoading?Array.from({length:6}).map((_,i)=><Skeleton key={i} className="h-8"/>):glance.map(([label,key])=><div key={key} className="flex items-center justify-between border-b divider pb-2"><span className="caption">{label}</span><span className="text-[13px] font-semibold tabular-nums">{num(data?.counts?.[key])}</span></div>)}</div></Card>
    </div>}
    </>}
  </div>;
}
