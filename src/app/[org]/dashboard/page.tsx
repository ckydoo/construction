'use client';
/* Home: Myla Assistant, what needs you today, money in and out, and your jobs. Nothing else. */
import Link from '@/components/AppLink';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { canRead, isExternal, canCreate, canWrite } from '@/lib/catalog';
import { apiGet, orgApi, PAGE_META } from '@/lib/client';
import { num, pct } from '@/lib/format';
import { toBase } from '@/lib/currency';
import { resourceFullyEnabled, moduleEnabled, hrefVisible } from '@/lib/module-visibility';
import { Button, Card, Icon, Badge, Skeleton, EmptyState } from '@/components/ui';
import EmailVerificationReminder from '@/components/EmailVerificationReminder';
import QuickstartCard from '@/components/QuickstartCard';
import HomeAssistant from '@/components/HomeAssistant';
import { useDisplayCurrency, useDisplayMoney } from '@/components/DisplayCurrencyProvider';
import { usePlatformPublic } from '@/lib/use-platform-public';
import { useStartAccess } from '@/components/StartAccess';
import { homeNeeds } from '@/lib/early-requests';
import { homeTasks, type HomeTask } from '@/lib/my-work';
import { jobStatus } from '@/lib/job-status';

type OV = { kpis:Record<string,number>; projects:any[]; attention:any[]; counts:Record<string,number>; currency:string };
/** Up to this many jobs are all listed. Above it, Home lists the ones to watch. */
const LIST_ALL_JOBS=5;
const TASKS_SHOWN=5;
/** Already covered by My work or the late invoice line, in the same words. */
const COVERED=new Set(['Site queries','Variations','Safety','Time sheets','Invoices','Wallets','All clear']);

function greeting(name:string){ const h=new Date().getHours(); return `Good ${h<12?'morning':h<17?'afternoon':'evening'}${name?`, ${name}`:''}`; }
function Section({title,link,href,children,testId}:{title:string;link?:string;href?:string;children:React.ReactNode;testId?:string}){
  return <section data-testid={testId} className="space-y-3"><div className="flex items-baseline justify-between gap-4"><h2 className="text-[17px] font-semibold text-ink-900 dark:text-white">{title}</h2>{link&&href&&<Link href={href} className="shrink-0 text-sm font-semibold text-brand-800 hover:underline dark:text-brand-300">{link}</Link>}</div>{children}</section>;
}
function Figure({label,value,note,late,href,phone=true,testId}:{label:string;value:string;note?:string;late?:boolean;href?:string;phone?:boolean;testId?:string}){
  const body=<><p className="text-[13px] muted sm:text-sm">{label}</p><p className="mt-1 truncate text-[21px] font-semibold tabular-nums tracking-tight text-ink-900 dark:text-white sm:text-[26px]">{value}</p>{note&&<p className={`mt-0.5 text-[13px] sm:text-sm ${late?'font-semibold text-red-700 dark:text-red-300':'muted'}`}>{note}</p>}</>;
  const cls=`card min-w-0 flex-1 p-3.5 sm:min-w-[200px] sm:px-5 sm:py-[18px] ${phone?'':'hidden sm:block'}`;
  return href?<Link href={href} data-testid={testId} className={`${cls} card-hover`}>{body}</Link>:<div data-testid={testId} className={cls}>{body}</div>;
}

export default function DashboardPage(){
  const formatMoney=useDisplayMoney(); const display=useDisplayCurrency();
  const {org}=useParams<{org:string}>(); const {demo}=usePlatformPublic();
  const {data:meta,error:metaError,refetch:reloadMeta}:any=useQuery({queryKey:['meta',org],queryFn:()=>apiGet(orgApi(org,PAGE_META)),staleTime:30_000});
  const dashboardDataAllowed=!!meta && meta.billing?.access!==false;
  // Until `meta` arrives, go by what the server knew when it drew the page, so nothing waits in line.
  const start=useStartAccess();
  const needs=homeNeeds(meta?{role:meta.role,config:meta.config,allowed:dashboardDataAllowed}:start||{role:'',config:{},allowed:false});
  const {data,isLoading}=useQuery<OV>({queryKey:['overview',org],staleTime:0,refetchOnMount:'always',queryFn:()=>apiGet(orgApi(org,'overview')),enabled:needs.overview});
  const config=meta?.config||{modules:[],resources:[]};
  const on=(id:string)=>resourceFullyEnabled(config,id);
  const mod=(id:string)=>moduleEnabled(config,id);
  // The API already leaves out what a role may not read. Hide those figures too:
  // a site supervisor should not be told the company has invoiced nothing.
  const role=meta?.role||'';
  const outside=isExternal(role), client=role==='CLIENT_EXTERNAL';
  const reads=(id:string)=>on(id)&&canRead(role,id);
  const showFinance=mod('finance')&&reads('arInvoices');
  const showPayables=!outside&&reads('apBills');
  const showReceipts=!outside&&reads('payments');
  const showWallets=client&&mod('wallets')&&canRead(role,'arInvoices');
  const {data:work}:any=useQuery({queryKey:['work-items',org],queryFn:()=>apiGet(orgApi(org,'work-items')),staleTime:30_000,enabled:needs.work});
  const {data:profitability}:any=useQuery({queryKey:['profitability',org],queryFn:()=>apiGet(orgApi(org,'profitability')),staleTime:60_000,enabled:needs.profitability});
  const {data:threeWay}:any=useQuery({queryKey:['three-way-match',org],queryFn:()=>apiGet(orgApi(org,'three-way-match')),staleTime:60_000,enabled:needs.threeWay});
  const k=data?.kpis; const base=data?.currency||'USD';
  const totalRecords=Object.entries(data?.counts||{}).filter(([k])=>on(k)).reduce((a,[,b])=>a+Number(b||0),0);
  const empty=!isLoading&&!!data&&totalRecords===0;
  if(metaError)return <div className="space-y-4"><h1 className="page-title">Home</h1><Card className="p-5"><p role="alert">Workspace access could not be loaded. Please try again.</p><Button onClick={()=>reloadMeta()}>Retry</Button></Card></div>;
  if(!meta)return <div className="space-y-4"><h1 className="page-title">Home</h1><p role="status" className="sr-only">Loading</p>{[0,1].map(i=><Card key={i} className="space-y-3 p-5"><Skeleton className="h-4 w-1/2"/><Skeleton className="h-3 w-1/3"/></Card>)}</div>;
  if(!dashboardDataAllowed)return <div className="space-y-4"><h1 className="page-title">Home</h1><Card className="p-5 space-y-3"><h2 className="font-semibold">Your workspace is ready</h2><p className="text-sm muted">Workspace data and editing are unavailable until subscription access is active. Your data has not been deleted.</p>{['OWNER','ADMIN'].includes(meta.role)?<Link className="btn-primary btn-md" href={`/${org}/billing`}>Review subscription</Link>:<p className="text-sm muted">Ask your company Owner or Admin to review the subscription.</p>}</Card></div>;

  const attention=(data?.attention||[]).filter((a:any)=>a.kind!=='All clear'&&hrefVisible(a.href,config)&&(outside||!COVERED.has(a.kind)));
  const tasks:HomeTask[]=[
    ...(outside||!data?[]:homeTasks({items:work?.items||[],base,format:formatMoney,toBase:(n,c)=>display.config?toBase(n,c,display.config):n,
      late:work?.lateInvoices||[],drafts:work?.draftInvoices||[]})),
    ...(threeWay?.summary?.blocked>0?[{key:'three-way',icon:'ClipboardCheck',title:`Check ${num(threeWay.summary.blocked)} payment hold${threeWay.summary.blocked===1?'':'s'}`,detail:'The order, delivery and bill do not agree',button:'Review',href:'/three-way-match'}]:[]),
    ...attention.map((a:any)=>({key:a.kind,icon:a.tone==='red'?'TriangleAlert':'Info',title:a.title,detail:a.detail,button:'Open',href:a.href})),
  ];
  const tasksLoading=isLoading||(!outside&&mod('dashboard')&&!work);
  const costs=new Map<string,any>((profitability?.jobs||[]).map((j:any)=>[j.id,j]));
  const jobs=(on('projects')?data?.projects||[]:[]).map((p:any)=>({...p,cost:costs.get(p.id),state:jobStatus(p,costs.get(p.id))}));
  const many=jobs.length>LIST_ALL_JOBS;
  const listed=many?[...jobs].sort((a,b)=>a.state.rank-b.state.rank||b.contractValue-a.contractValue).slice(0,3):jobs;
  const today=new Date().toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric'}).replace(',','');
  return <div className="space-y-7">
    <EmailVerificationReminder userId={meta?.user?.id} email={meta?.user?.email} emailVerified={meta?.user?.emailVerified}/>
    {meta?.user?.temporaryPassword&&<Card className="p-4"><p className="text-sm font-semibold">Change your temporary password</p><p className="mt-1 text-xs muted">Choose a private password when you can.</p><Link className="mt-2 inline-block text-sm text-brand-700 underline" href={`/accept-invite/password?next=${encodeURIComponent(`/${org}/dashboard`)}`}>Change password</Link></Card>}
    <div><h1 className="page-title">{greeting(String(meta.user?.name||'').split(' ')[0])}</h1>
      <p className="mt-1 text-[15px] muted">{outside?`Your work with ${meta?.org?.name}`:today}{many&&!outside?` · ${num(jobs.length)} jobs running`:''}</p></div>
    <HomeAssistant org={org} meta={meta}/>
    <QuickstartCard org={org} counts={data?.counts||null} config={config} role={role}/>
    {empty&&(demo||!canWrite(role,'clients'))&&<Card><EmptyState icon="Database" title="Nothing here yet" description={demo?'Load demo data to look around, or start by adding your first client and job.':canWrite(role,'clients')?'Start by adding your first client and job.':'Jobs and records shared with you will appear here.'} action={demo?<Link href={`/${org}/settings?tab=data`}><Button variant="primary" icon="Database">Load demo data</Button></Link>:on('clients')&&canWrite(role,'clients')?<Link href={`/${org}/m/clients?new=1`}><Button variant="primary" icon="Plus">Add your first client</Button></Link>:undefined}/></Card>}
    {!empty&&<>
    {(tasksLoading||tasks.length>0||!outside)&&<Section testId="dashboard-my-work" title="Needs you today" link={!outside&&mod('dashboard')?'See all my work':undefined} href={`/${org}/my-work`}>
      <Card className="divide-y divide-slate-200 overflow-hidden dark:divide-ink-800">
        {tasksLoading?Array.from({length:3}).map((_,i)=><div key={i} className="px-5 py-4"><Skeleton className="mb-2 h-4 w-1/2"/><Skeleton className="h-3 w-1/3"/></div>)
          :!tasks.length?<p className="flex items-center gap-3 px-4 py-5 text-[15px] sm:px-5"><Icon name="CheckCircle2" size={20} className="text-emerald-600"/>Nothing is waiting for you.</p>
          :tasks.slice(0,TASKS_SHOWN).map(t=><Link key={t.key} href={`/${org}${t.href}`} data-testid={t.key==='three-way'?'dashboard-three-way-match':undefined} className="group flex min-h-16 items-center gap-3 px-3.5 py-2.5 transition hover:bg-slate-50 dark:hover:bg-ink-800/60 sm:gap-4 sm:px-5 sm:py-3.5">
            <Icon name={t.icon} size={20} className="hidden shrink-0 text-ink-600 dark:text-slate-400 sm:block"/>
            <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold text-ink-900 dark:text-white">{t.title}</span>{t.detail&&<span className="block truncate text-[13px] muted sm:text-sm">{t.detail}</span>}</span>
            <span aria-hidden="true" className="btn-outline hidden h-11 min-w-[92px] rounded-lg border-slate-300 px-4 text-sm font-semibold sm:inline-flex">{t.button}</span>
            <Icon name="ChevronRight" size={18} className="shrink-0 text-ink-500 sm:hidden"/>
          </Link>)}
      </Card>
    </Section>}
    {(showFinance||showPayables||showWallets)&&<div className="flex flex-wrap gap-2.5 sm:gap-4">
      {isLoading||!k?Array.from({length:3}).map((_,i)=><Card key={i} className="min-w-[150px] flex-1 p-5"><Skeleton className="mb-3 h-3 w-1/2"/><Skeleton className="h-7 w-2/3"/></Card>):<>
        {showFinance&&client&&<Figure label="Invoiced to you" value={formatMoney(k.billed,base,true)} note={`${formatMoney(k.received,base,true)} paid so far`} href={`/${org}/m/arInvoices`}/>}
        {showFinance&&<Figure label={client?'Still to pay':'Clients owe you'} value={formatMoney(k.outstanding,base,k.outstanding>=1e6)} note={k.lateInvoices?`${formatMoney(k.lateReceivable,base,k.lateReceivable>=1e6)} is late`:k.outstanding>0?'Nothing is late':'No unpaid invoices'} late={!!k.lateInvoices} href={`/${org}/m/arInvoices`}/>}
        {showPayables&&<Figure label="You owe suppliers" value={formatMoney(k.payables,base,k.payables>=1e6)} note={k.payablesDue>0?`${formatMoney(k.payablesDue,base,k.payablesDue>=1e6)} due this week`:k.payables>0?'Nothing due this week':'No unpaid bills'} href={`/${org}/m/apBills`}/>}
        {showReceipts&&<Figure phone={!showPayables} label="Received this month" value={formatMoney(k.receivedThisMonth,base,k.receivedThisMonth>=1e6)} note={`${num(k.receiptsThisMonth)} payment${k.receiptsThisMonth===1?'':'s'}`} href={`/${org}/m/payments`}/>}
        {showWallets&&<Figure label="Paid in advance" value={formatMoney(k.walletBalance,base,true)} note={`${formatMoney(k.walletFunded,base,true)} set aside for jobs`} phone={false}/>}
        {many&&profitability?.summary?.projectCount>0&&<Figure phone={false} testId="dashboard-profitability" label="Expected profit" value={formatMoney(profitability.summary.forecastMargin,profitability.base,true)} note={`${pct(profitability.summary.marginPct)} of contract value`} href={`/${org}/profitability`}/>}
      </>}
    </div>}
    {on('projects')&&<Section title={many?'Jobs to watch':'Your jobs'} link={jobs.length?(many?`See all ${num(jobs.length)} jobs`:'See all jobs'):undefined} href={`/${org}/m/projects`}>
      <Card className="divide-y divide-slate-200 overflow-hidden dark:divide-ink-800">
        {isLoading?Array.from({length:3}).map((_,i)=><div key={i} className="px-5 py-4"><Skeleton className="mb-2 h-4 w-1/2"/><Skeleton className="h-3 w-1/3"/></div>)
          :!listed.length?<EmptyState compact icon="HardHat" title="No jobs running" description={k?.pipelineProjects?`${num(k.pipelineProjects)} still being priced or planned.`:undefined} action={!outside&&canCreate(role,'projects')?<Link href={`/${org}/m/projects?new=1`} className="btn-outline btn-md">Add a job</Link>:undefined}/>
          :listed.map((p:any)=><Link key={p.id} href={`/${org}/projects/${p.id}`} className="flex items-center gap-x-6 px-3.5 py-3 transition hover:bg-slate-50 dark:hover:bg-ink-800/60 sm:px-5 sm:py-4">
            <span className="min-w-0 flex-[2]"><span className="block truncate text-[15px] font-semibold text-ink-900 dark:text-white">{p.name}</span><span className="hidden truncate text-sm muted sm:block">{(many?[p.location,p.cost?.managerName&&`manager ${p.cost.managerName}`]:[p.type,p.contractValue>0&&formatMoney(p.contractValue,base)]).filter(Boolean).join(' · ')}</span><span className="block text-[13px] muted sm:hidden">{p.progress}% done</span></span>
            <span className="hidden min-w-0 flex-1 text-sm sm:block"><span className="flex justify-between"><span className="muted">Work done</span><span className="font-semibold tabular-nums">{p.progress}%</span></span><span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-ink-800"><span className="block h-full rounded-full bg-ink-900 dark:bg-slate-200" style={{width:`${Math.min(100,Math.max(0,p.progress))}%`}}/></span></span>
            {p.cost&&<span className="hidden min-w-0 flex-1 text-sm lg:block"><span className="block muted">{p.cost.budget>0?'Spent of budget':'Spent so far'}</span><span className="block truncate font-semibold tabular-nums">{formatMoney(p.cost.actualCost,base,p.cost.actualCost>=1e6)}{p.cost.budget>0&&` of ${formatMoney(p.cost.budget,base,p.cost.budget>=1e6)}`}</span></span>}
            <span className="shrink-0 text-right sm:w-[176px]"><Badge tone={p.state.tone} className="rounded-full px-2.5 py-1 text-[13px] font-semibold">{p.state.label}</Badge></span>
          </Link>)}
      </Card>
    </Section>}
    </>}
  </div>;
}
