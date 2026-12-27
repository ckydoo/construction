'use client';
import { statusLabel } from '@/lib/labels';
import { Suspense, useMemo, useState } from 'react';
import Link from '@/components/AppLink';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiSend, orgApi, PAGE_META } from '@/lib/client';
import { date, dayMonth, num } from '@/lib/format';
import { useDisplayMoney } from '@/components/DisplayCurrencyProvider';
import { Card, CardHead, Button, Icon, Badge, StatusPill, Skeleton, ProgressBar, EmptyState } from '@/components/ui';
import ResourceTable from '@/components/ResourceTable';
import RecordDetail from '@/components/RecordDetail';
import JobBudgetReview from '@/components/JobBudgetReview';
import ActionMenu, { type MenuAction } from '@/components/ActionMenu';
import { JOB_SECTIONS, SITE_GROUPS, jobResourceVisible, visibleJobSections } from '@/lib/job-sections';
import { draftInvoices, jobAttention, jobHealth, type BudgetRow, type RecordSummary } from '@/lib/job-overview';
import CloseProjectDrawer from '@/components/CloseProjectDrawer';
import { RESOURCE_MAP } from '@/lib/resources';
import { canRead, canWrite, canDelete, isExternal } from '@/lib/catalog';
import { moduleEnabled, visibleRefTargets, hrefVisible } from '@/lib/module-visibility';
import { portalDef } from '@/lib/portal';
import RecordForm, { type RefOptions } from '@/components/RecordForm';
import { useToast } from '@/components/Providers';
import { userMessage } from '@/lib/user-message';
import { withoutIds } from '@/lib/activity-text';
import { jobInvoiceDraft } from '@/lib/job-invoice';
import { ClaimsList, CostBySection, FinanceDrawers, FinanceFigures, VariationsList, type VariationTarget } from '@/components/JobFinances';
import Subcontracts from '@/components/Subcontracts';
import CouncilInspections from '@/components/CouncilInspections';
import { councilAlerts } from '@/lib/council';
import { extraDays } from '@/lib/extra-time-days';
import type { JobFinance } from '@/lib/job-finance';
import { localDay } from '@/lib/quote-studio';

const FINANCE_RECORDS=['arInvoices','paymentApps','purchaseOrders','apBills','expenses','contracts'];

export default function Page(){ return <Suspense fallback={<Skeleton className="h-96"/>}><ProjectPage/></Suspense>; }

function Figure({label,value,sub,alert}:{label:string;value:string;sub?:string;alert?:boolean}){
  return <Card className="p-4 sm:p-5"><p className="text-[13px] muted sm:text-sm">{label}</p><p className="mt-1.5 text-xl font-semibold tabular-nums tracking-tight text-ink-900 dark:text-white sm:text-[26px]">{value}</p>{sub&&<p className={`mt-1.5 text-[13px] ${alert?'font-medium text-red-700 dark:text-red-300':'muted'}`}>{sub}</p>}</Card>;
}
function Bar({label,value,tone}:{label:string;value:number;tone:string}){
  return <div><div className="mb-2 flex items-center justify-between text-sm"><span className="muted">{label}</span><span className="font-semibold tabular-nums">{value}%</span></div>
    <div className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-ink-700" role="progressbar" aria-label={label} aria-valuenow={Math.min(100,value)} aria-valuemin={0} aria-valuemax={100}><div className={`h-full rounded-full ${tone}`} style={{width:`${Math.min(100,value)}%`}}/></div></div>;
}

function ProjectPage(){
  const formatMoney=useDisplayMoney();
  const {org,id}=useParams<{org:string;id:string}>();
  const router=useRouter(), params=useSearchParams();
  const [showAll,setShowAll]=useState(false), [detailsOpen,setDetailsOpen]=useState(false);
  const [closeOpen,setCloseOpen]=useState(false);
  const [variation,setVariation]=useState<VariationTarget>(null), [emailing,setEmailing]=useState<any>(null), [releasing,setReleasing]=useState(false);
  const [form,setForm]=useState<'job'|'invoice'|null>(null);
  const [invoiceDraft,setInvoiceDraft]=useState<Record<string,unknown>|undefined>();
  const [formErrors,setFormErrors]=useState<Record<string,string>|undefined>();
  const qc=useQueryClient(), toast=useToast();
  const {data,isLoading,refetch}=useQuery({queryKey:['project',org,id],queryFn:()=>apiGet(orgApi(org,`projects/${id}`))});
  const {data:meta}:any=useQuery({queryKey:['meta',org],queryFn:()=>apiGet(orgApi(org,PAGE_META))});
  const p=data?.project, t=data?.totals, g=data?.grouped||{}, cur=data?.currency||'USD';
  const d=data?.display, recordCur=p?.currency||cur;
  const role=meta?.role||'ADMIN';
  const config=meta?.config||{modules:[],resources:[]};
  const on=(id:string)=>jobResourceVisible(config,role,id);
  const mod=(id:string)=>moduleEnabled(config,id);
  const tabs=visibleJobSections(config,role);
  // The open tab and list live in the address, so Back and Refresh keep the person's place.
  const tab=tabs.find(x=>x.id===params.get('tab'))?.id||'overview';
  const listParam=params.get('list')||'';
  const list=JOB_SECTIONS.find(x=>x.id===tab)?.resources.includes(listParam)&&on(listParam)?listParam:null;
  const go=(to:string,resource?:string)=>router.push(`/${org}/projects/${encodeURIComponent(id)}${to==='overview'?'':`?tab=${to}${resource?`&list=${resource}`:''}`}`,{scroll:false});
  const canEdit=canWrite(role,'projects'), canRemove=canDelete(role);
  const showWallet=mod('wallets')&&hrefVisible(data?.wallet?.href,config);
  const save=useMutation({
    mutationFn:({kind,values}:{kind:'job'|'invoice'|'start'|'reopen';values:Record<string,any>})=>kind==='invoice'
      ?apiSend(orgApi(org,'records/arInvoices'),'POST',values)
      :apiSend(orgApi(org,`records/projects/${id}`),'PATCH',values),
    onSuccess:async(r:any,{kind})=>{
      setForm(null);setFormErrors(undefined);
      toast.push({tone:'success',title:kind==='invoice'?'Draft invoice created':kind==='start'?'Job started':kind==='reopen'?'Job reopened':'Job updated',description:kind==='invoice'?`${r?.row?.number||'The invoice'} is under Finances. Open it to check and issue it.`:undefined});
      if(kind==='invoice')go('finances','arInvoices');
      await qc.invalidateQueries();
    },
    onError:(e:any,{kind})=>{
      if(kind==='job'||kind==='invoice')setFormErrors(e.details&&typeof e.details==='object'?e.details:undefined);
      const details=e.details&&typeof e.details==='object'?Object.values(e.details).filter((v):v is string=>typeof v==='string').join(' '):'';
      toast.push({tone:'error',title:kind==='invoice'?'Could not create the invoice':'Could not update the job',description:details||userMessage(e,'Please try again.')});
    },
  });
  const openForm=(kind:'job'|'invoice')=>{ setFormErrors(undefined); if(kind==='invoice')setInvoiceDraft(jobInvoiceDraft(p,g.arInvoices||[],localDay(),localDay(30))); setForm(kind); };
  const refTargets=useMemo(()=>visibleRefTargets(RESOURCE_MAP.projects,config).filter(target=>canRead(role,target)),[meta,role]);
  const refIds=useMemo(()=>{
    const out:Record<string,string[]>={};
    for(const target of refTargets){
      const keys=RESOURCE_MAP.projects.fields.filter(f=>f.type==='ref'&&f.ref===target).map(f=>f.key);
      const ids=keys.map(k=>String((p||{})[k]||'')).filter(Boolean);
      if(ids.length) out[target]=Array.from(new Set(ids)).slice(0,150);
    }
    return out;
  },[p,refTargets]);
  const {data:refs}:any=useQuery<RefOptions>({queryKey:['projectRefs',org,id,refIds],queryFn:async()=>{
    const entries=await Promise.all(Object.entries(refIds).map(async ([target,ids])=>{
      try{const d:any=await apiGet(orgApi(org,`records/${target}?mode=refs&ids=${encodeURIComponent(ids.join(','))}`));return [target,d.options] as const;}
      catch{return [target,[]] as const;}
    }));
    return Object.fromEntries(entries);
  },enabled:Object.keys(refIds).length>0,staleTime:60_000});
  if(isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-1/2"/><div className="grid gap-4 sm:grid-cols-4">{Array.from({length:4}).map((_,i)=><Skeleton key={i} className="h-28"/>)}</div><Skeleton className="h-96"/></div>;
  if(!p) return <Card><EmptyState icon="HardHat" title="Job not found" description="This job may have been deleted." action={<Link href={`/${org}/m/projects`}><Button variant="primary">Back to jobs</Button></Link>}/></Card>;
  const outside=isExternal(role); // clients and subcontractors never see the builder's costs
  const today=new Date().toISOString().slice(0,10);
  const managerName=(refs?.employees||[]).find((o:any)=>o.value===p.manager)?.label||'';
  const cost=data?.cost, owed=data?.owed, records:Record<string,RecordSummary>=data?.records||{};
  const closed=p.status==='CLOSED', notStarted=['BID','PLANNING'].includes(p.status);
  const health=jobHealth(p.progress,outside?undefined:cost?.actual,cost?.budget);
  const info:[string,any][]=[
    ...(on('clients')?[['Client',p.clientName||'—']] as [string,any][]:[]),
    ...(on('employees')?[['Job manager',managerName||'—']] as [string,any][]:[]),
    ['Location',p.location],['Type of job',p.type],['Contract form',p.contractFlavour],['Job reference',p.code],
    ['Start date',p.startDate&&date(p.startDate)],['Planned completion',p.endDate&&`${date(p.endDate)}${extraDays(p)>0?`, with ${extraDays(p)} extra ${extraDays(p)===1?'day':'days'} approved`:''}`],['Currency',recordCur===cur?cur:`${recordCur}, shown in ${cur}`],
  ];
  const canInvoice=on('arInvoices')&&canWrite(role,'arInvoices')&&!closed;
  const canStart=canEdit&&notStarted;
  // Costs typed as one figure cannot be shown by section.
  const bySection=!!data?.finance?.costs?.some((r:any)=>r.budget||r.cost||r.onOrder)&&data.finance.work.length>1;
  const startJob=()=>save.mutate({kind:'start',values:{status:'ACTIVE',...(p.startDate?{}:{startDate:localDay()})}});
  const finance:JobFinance|null=data?.finance||null;
  const canClaim=!!finance?.work.length&&!closed&&(canInvoice||(on('paymentApps')&&canWrite(role,'paymentApps')));
  const canVary=!!finance&&on('changeOrders')&&canWrite(role,'changeOrders')&&!closed;
  const claimHref=`/${org}/projects/${encodeURIComponent(id)}/claim`;
  const money=tab==='finances';
  // The deposit is asked for before any work is claimed, so it leads until it is sent.
  const unsentDeposit=canInvoice?draftInvoices(g.arInvoices).find((i:any)=>i.kind==='DEPOSIT'):undefined;
  const mainAction=canStart&&!money?<Button variant="primary" icon="Rocket" loading={save.isPending&&save.variables?.kind==='start'} onClick={startJob}>Start job</Button>
    :unsentDeposit?<Link href={`/${org}/m/arInvoices?open=${encodeURIComponent(unsentDeposit.id)}`} className="btn-primary btn-md"><Icon name="Send" size={15}/>Send deposit invoice</Link>
    :canClaim?<Button variant="primary" icon="FileText" onClick={()=>router.push(claimHref)}>New claim</Button>
    :canInvoice?<Button variant="primary" icon="FileText" onClick={()=>openForm('invoice')}>Create invoice</Button>:null;
  const actions:MenuAction[]=[
    ...(canStart&&money?[{label:'Start job',icon:'Rocket',onSelect:startJob}]:[]),
    ...(canClaim&&(canStart&&!money||unsentDeposit)?[{label:'New claim',icon:'FileText',href:claimHref}]:[]),
    ...(canVary?[{label:'Add a variation',icon:'Plus',onSelect:()=>setVariation({})}]:[]),
    ...(canInvoice&&(canClaim||canStart&&!money)?[{label:'Create another invoice',icon:'Receipt',onSelect:()=>openForm('invoice')}]:[]),
    ...(on('arInvoices')&&canWrite(role,'arInvoices')&&finance&&finance.retention.left>finance.retention.drafted?[{label:'Release retention',icon:'Wallet',onSelect:()=>setReleasing(true)}]:[]),
    ...(on('tasks')&&canWrite(role,'tasks')&&!closed?[{label:'Add a task',icon:'CheckSquare',href:`/${org}/m/tasks?new=1&project=${encodeURIComponent(id)}`}]:[]),
    ...(on('rfis')&&canWrite(role,'rfis')&&!closed?[{label:'Raise a site query',icon:'MessageCircleQuestion',href:`/${org}/m/rfis?new=1&project=${encodeURIComponent(id)}`}]:[]),
    ...(canEdit&&!closed?[{label:'Edit job',icon:'Pencil',onSelect:()=>openForm('job')},{label:'Close job',icon:'Lock',onSelect:()=>setCloseOpen(true)}]:[]),
    ...(canEdit&&closed?[{label:'Reopen job',icon:'RotateCcw',onSelect:()=>save.mutate({kind:'reopen',values:{status:'ACTIVE'}})}]:[]),
  ];
  const retentionDue=canInvoice||closed&&on('arInvoices')&&canWrite(role,'arInvoices')?finance?.retention.due||0:0;
  const attention=[...(retentionDue>0?[{key:'retention',icon:'Wallet',title:`Release retention, ${formatMoney(retentionDue,finance!.currency)}`,detail:'The work is complete, so this can be invoiced',button:'Release',href:`/projects/${encodeURIComponent(id)}?tab=finances`}]:[]),...(outside||closed?[]:councilAlerts(p,localDay()).map(x=>({key:`council-${x.stage.id}`,icon:'Stamp',title:x.title,detail:x.detail,button:'Open',href:`/projects/${encodeURIComponent(id)}?tab=work`}))),...(closed?[]:jobAttention({grouped:g,role,currency:recordCur,today,format:(n,c)=>formatMoney(n,c),day:dayMonth}))];
  const overdue=owed?.daysOverdue>0?`${owed.daysOverdue} day${owed.daysOverdue===1?'':'s'} overdue`:'';
  const contractFigure=role!=='SUBCONTRACTOR_EXTERNAL'&&<Figure label="Contract value" value={data?.finance?formatMoney(data.finance.claim.contract,data.finance.currency):formatMoney(d?.contractValue,cur)} sub={on('arInvoices')?`${formatMoney(t?.billed,cur)} invoiced so far`:undefined}/>;
  const owedFigure=owed&&<Figure label={outside?'Still to pay':'Outstanding'} value={formatMoney(owed.outstanding,cur)} sub={overdue||(owed.outstanding>0?'None of it is overdue':'Nothing is owed')} alert={!!overdue}/>;
  const costNote=!outside&&Number(d?.costNotIncluded)>0&&<p className="text-sm muted" data-testid="cost-note">Cost to date is a figure typed on this job or its budget. {formatMoney(d.costNotIncluded,cur)} of recorded bills, claims, time and repairs is not in it. Clear the typed figure to use the recorded costs.</p>;
  const lines:BudgetRow[]=cost?.lines||[];
  const row=(resource:string)=>{ const x=records[resource]; if(!on(resource)) return null; const def=RESOURCE_MAP[resource];
    return <button key={resource} type="button" onClick={()=>go(tab,resource)} className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-slate-50 dark:hover:bg-ink-800/60 sm:px-5">
      <Icon name={def.icon} size={18} className="shrink-0 muted"/>
      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink-900 dark:text-white">{def.label}</span><span className="block text-[13px] muted">{x?.count?`${num(x.count)} ${x.count===1?'record':'records'}`:'None yet'}</span></span>
      {x?.note&&<Badge tone={x.urgent?'red':'amber'}>{x.note}</Badge>}
      {tab==='finances'&&x?.total!=null&&x.count>0&&<span className="shrink-0 text-sm font-semibold tabular-nums">{formatMoney(x.total,cur)}</span>}
      <Icon name="ChevronRight" size={16} className="shrink-0 muted"/>
    </button>; };
  const group=(label:string,resources:string[])=>resources.some(on)&&<section key={label}><h2 className="mb-2.5 text-[17px] font-semibold text-ink-900 dark:text-white">{label}</h2><Card className="divide-y divider overflow-hidden">{resources.map(row)}</Card></section>;
  const section=tabs.find(x=>x.id===tab);

  return <div className="space-y-6">
    <div><Link href={`/${org}/m/projects`} className="inline-flex min-h-8 items-center gap-1.5 text-sm muted hover:text-ink-900 dark:hover:text-white"><Icon name="ArrowLeft" size={15}/>All jobs</Link>
      <div className="mt-1 flex items-start justify-between gap-3"><div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2.5"><h1 className="page-title">{p.name}</h1><StatusPill status={p.status}/>{!closed&&['AT_RISK','DELAYED'].includes(p.health)&&<Badge tone={p.health==='AT_RISK'?'amber':'red'}>{statusLabel(p.health)}</Badge>}</div>
        <p className="mt-1.5 text-sm muted">{[on('clients')&&p.clientName,p.location,p.endDate&&`due ${dayMonth(p.endDate)}`,managerName&&`managed by ${managerName}`].filter(Boolean).join(' · ')||p.number}</p></div>
        <div className="flex shrink-0 gap-2">{mainAction&&<span className={actions.length?'hidden sm:inline-flex':'inline-flex'}>{mainAction}</span>}{money&&canVary&&<span className="hidden md:inline-flex"><Button icon="Plus" onClick={()=>setVariation({})}>Add a variation</Button></span>}<ActionMenu label="More job actions" title={p.name} items={actions} testId="job-menu"/></div></div>
      {mainAction&&actions.length>0&&<div className="mt-4 sm:hidden [&>a]:w-full [&>button]:w-full">{mainAction}</div>}
    </div>
    <nav aria-label="Job sections" className="area-tabs flex gap-x-5 overflow-x-auto sm:gap-x-7">
      {tabs.map(x=><button key={x.id} type="button" aria-current={x.id===tab?'page':undefined} onClick={()=>go(x.id)} className={`flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 text-sm transition ${x.id===tab?'border-brand-500 font-semibold text-ink-900 dark:text-white':'border-transparent font-medium muted hover:text-ink-900 dark:hover:text-white'}`}>{x.label}</button>)}
    </nav>
    {closed&&<Card className="flex items-center gap-3 p-4"><Icon name="Lock" size={18} className="shrink-0 muted"/><div className="min-w-0"><p className="text-sm font-semibold">Closed{p.closedOn?` on ${date(p.closedOn)}`:''}{p.closureType?` · ${({COMPLETION:'Successful completion',CANCELLATION:'Cancellation',ADMINISTRATIVE:'Administrative closure'} as any)[p.closureType]||p.closureType}`:''}</p>{p.closureNote&&<p className="mt-0.5 text-[13px] muted">{p.closureNote}</p>}</div></Card>}

    {tab==='overview'&&<>
      <Card className="p-4 sm:p-5"><p className="text-[15px] font-semibold text-ink-900 dark:text-white" data-testid="job-health">{health.text}</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 sm:gap-10"><Bar label="Work done" value={health.done} tone="bg-ink-900 dark:bg-slate-200"/>{health.used!==null&&<Bar label="Budget used" value={health.used} tone={health.tone==='over'?'bg-red-600':'bg-brand-500'}/>}</div>
      </Card>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
        {contractFigure}
        {!outside&&cost&&<Figure label="Cost to date" value={formatMoney(d?.costToDate,cur)} sub={cost?.budget>0?(cost.actual>cost.budget?`${formatMoney(cost.actual-cost.budget,cur)} over the budget`:`${formatMoney(cost.budget-cost.actual,cur)} left in the budget`):'No budget set'} alert={cost?.budget>0&&cost.actual>cost.budget}/>}
        {!outside&&cost?.committed>0&&<Figure label="Ordered, not yet billed" value={formatMoney(cost.committed,cur)} sub="Placed with suppliers"/>}
        {owedFigure}
      </div>
      {costNote}
      {attention.length>0&&<section><h2 className="mb-3 text-[17px] font-semibold text-ink-900 dark:text-white">Needs your attention</h2><Card className="divide-y divider overflow-hidden">
        {(showAll?attention:attention.slice(0,3)).map(a=><div key={a.key} className="flex items-center gap-4 px-4 py-3 sm:px-5"><Icon name={a.icon} size={19} className="hidden shrink-0 muted sm:block"/><div className="min-w-0 flex-1"><p className="text-sm font-semibold text-ink-900 dark:text-white">{a.title}</p>{a.detail&&<p className="mt-0.5 text-[13px] muted">{a.detail}</p>}</div><Link href={`/${org}${a.href}`} className="btn-outline btn-md shrink-0">{a.button}</Link></div>)}
        {attention.length>3&&<button type="button" className="min-h-11 w-full px-5 py-2.5 text-left text-[13px] font-semibold text-ink-900 hover:bg-slate-50 dark:text-white dark:hover:bg-ink-800/60" onClick={()=>setShowAll(v=>!v)}>{showAll?'Show fewer':`See all ${attention.length}`}</button>}
      </Card></section>}
      <details className="card overflow-hidden" open={detailsOpen} onToggle={e=>setDetailsOpen(e.currentTarget.open)}>
        <summary className="cursor-pointer px-4 py-4 text-sm font-semibold sm:px-5">Job details <span className="ml-1 font-normal muted">Dates, contract, manager and scope</span></summary>
        {detailsOpen&&<div className="space-y-5 border-t divider p-4 sm:p-5">
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">{info.map(([l,v])=><div key={l}><dt className="text-[13px] muted">{l}</dt><dd className="mt-0.5 text-sm text-ink-900 dark:text-slate-100">{v||'—'}</dd></div>)}</dl>
          {p.scope&&<div><p className="text-[13px] muted">Scope of works</p><p className="mt-1 whitespace-pre-line text-sm leading-relaxed">{withoutIds(p.scope)}</p></div>}
          <RecordDetail org={org} def={portalDef(RESOURCE_MAP.projects,role)} row={p} open={false} inline onClose={()=>{}} refs={refs||{}} canEdit={canEdit} canRemove={canRemove}/>
        </div>}
      </details>
    </>}

    {list&&<div className="space-y-4"><button type="button" onClick={()=>go(tab)} className="inline-flex min-h-8 items-center gap-1.5 text-sm muted hover:text-ink-900 dark:hover:text-white"><Icon name="ArrowLeft" size={15}/>{section?.label}</button><ResourceTable key={list} org={org} resource={list} embedded fixedProjectId={id}/></div>}

    {!list&&tab==='work'&&<div className="space-y-8">
      {['tasks','changeOrders'].filter(on).map(r=><ResourceTable key={r} org={org} resource={r} embedded fixedProjectId={id}/>)}
      {!outside&&<CouncilInspections org={org} project={p} canEdit={canEdit&&!closed}/>}
      {data?.sourceDocument&&<Card className="p-4 sm:p-5"><h2 className="text-sm font-semibold">Original quotation</h2><Link className="mt-1 inline-block text-sm underline" href={data.sourceDocument.href}>{data.sourceDocument.number} · {data.sourceDocument.title}</Link><p className="mt-1 text-[13px] muted">These are the quotation’s current lines. They change if the quotation is edited.</p>{data.sourceDocument.items?.length>0&&<details className="mt-3"><summary className="cursor-pointer text-sm font-medium">View the lines</summary><ul className="mt-2 divide-y divider">{data.sourceDocument.items.map((line:any,i:number)=><li key={i} className="flex justify-between gap-4 py-2 text-sm"><span>{line.description}</span><span className="shrink-0 muted">{line.qty} {line.unit}</span></li>)}</ul></details>}</Card>}
    </div>}

    {!list&&tab==='finances'&&<div className="space-y-8">
      {finance?<div className="space-y-4"><FinanceFigures finance={finance} owed={on('arInvoices')?owed:null} today={today} format={n=>formatMoney(n,finance.currency)}/>
        {retentionDue>0&&<Card className="flex flex-wrap items-center justify-between gap-3 p-4"><p className="text-sm"><span className="font-semibold text-ink-900 dark:text-white">{formatMoney(finance.retention.due,finance.currency)} of retention is due.</span> <span className="muted">The work is complete, so you can invoice it.</span></p><Button onClick={()=>setReleasing(true)}>Release retention</Button></Card>}{costNote}</div>
      :<div className="space-y-4"><div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
        {role!=='SUBCONTRACTOR_EXTERNAL'&&<Figure label="Contract value" value={formatMoney(d?.contractValue,cur)} sub={on('changeOrders')&&t?.variations?`includes ${formatMoney(t.variations,cur)} in approved variations`:undefined}/>}
        {on('arInvoices')&&<Figure label="Invoiced" value={formatMoney(t?.billed,cur)} sub={`${formatMoney(t?.receivedFromInvoices,cur)} paid`}/>}
        {owedFigure}
        {d?.margin!=null&&<Figure label="Contract less cost to date" value={formatMoney(d.margin,cur)} sub="Not profit: more cost may still come"/>}
      </div>{costNote}</div>}
      {bySection&&<CostBySection finance={finance!} action={on('budgets')&&<Button size="sm" onClick={()=>go('finances','budgets')}>{canWrite(role,'budgets')?'Change the budget':'Open the budget'}</Button>}/>}
      {!bySection&&!outside&&cost&&(cost.budget>0||cost.actual>0)&&<section><div className="mb-2.5 flex items-center justify-between gap-3"><h2 className="text-[17px] font-semibold text-ink-900 dark:text-white">Costs against budget</h2>{on('budgets')&&<Button size="sm" onClick={()=>go('finances','budgets')}>{canWrite(role,'budgets')?'Change the budget':'Open the budget'}</Button>}</div>
        <Card className="overflow-x-auto"><table className="w-full min-w-[560px]"><thead><tr className="border-b divider"><th className="list-th text-left">Cost</th><th className="list-th text-right">Budget</th><th className="list-th text-right">Cost to date</th><th className="list-th text-right">Remaining</th><th className="list-th text-right">Used</th></tr></thead>
          <tbody className="divide-y divider">
            {lines.map(l=><tr key={l.key}><td className="list-td">{l.name}</td><td className="list-td text-right tabular-nums">{formatMoney(l.budget,cur)}</td>{l.cost===null?<td className="list-td text-right muted" colSpan={3}>Not split by line</td>:<><td className="list-td text-right tabular-nums">{formatMoney(l.cost,cur)}</td><td className={`list-td text-right tabular-nums ${l.cost>l.budget?'font-medium !text-red-700 dark:!text-red-300':''}`}>{formatMoney(l.budget-l.cost,cur)}</td><td className="list-td text-right tabular-nums">{l.budget?`${Math.round(l.cost/l.budget*100)}%`:'—'}</td></>}</tr>)}
            <tr className="font-semibold"><td className="list-td">Total</td><td className="list-td text-right tabular-nums">{cost.budget>0?formatMoney(cost.budget,cur):'—'}</td><td className="list-td text-right tabular-nums">{formatMoney(cost.actual,cur)}</td><td className={`list-td text-right tabular-nums ${cost.budget>0&&cost.actual>cost.budget?'!text-red-700 dark:!text-red-300':''}`}>{cost.budget>0?formatMoney(cost.budget-cost.actual,cur):'—'}</td><td className="list-td text-right tabular-nums">{cost.budget>0?`${Math.round(cost.actual/cost.budget*100)}%`:'—'}</td></tr>
          </tbody></table></Card>
        {(cost.source==='transactions'&&cost.categories?.length>0||cost.forecast>0)&&<p className="mt-2.5 text-[13px] muted">{[cost.source==='transactions'&&cost.categories?.length>0&&`Made up of ${cost.categories.map((c:any)=>`${c.label.toLowerCase()} ${formatMoney(c.value,cur)}`).join(', ')}.`,cost.forecast>0&&`Expected cost still to come: ${formatMoney(cost.forecast,cur)}.`].filter(Boolean).join(' ')}</p>}
      </section>}
      {on('budgets')&&!closed&&!(g.budgets||[]).length&&!(Number(p.budget)>0)&&<JobBudgetReview key={id} org={org} project={p} meta={meta} budgets={g.budgets||[]} onSaved={()=>refetch()}/>}
      {finance&&on('arInvoices')&&<ClaimsList org={org} projectId={id} finance={finance} today={today} canWriteTo={r=>on(r)&&canWrite(role,r)&&!closed}/>}
      {finance&&<Subcontracts org={org} projectId={id} rows={data?.subcontracts||[]} currency={finance.currency} sections={finance.work.filter(w=>w.price>0).map(w=>w.name)} closed={closed} canBill={on('apBills')&&canWrite(role,'apBills')}/>}
      {finance&&on('changeOrders')&&<VariationsList org={org} projectId={id} finance={finance} rows={g.changeOrders||[]} canEdit={canVary} onEdit={row=>setVariation({row})} onEmail={setEmailing}/>}
      {group('Records for this job',FINANCE_RECORDS)}
      {showWallet&&<Card><CardHead title="Client wallet" subtitle="Money the client paid in advance and set aside for this job" action={data?.wallet?.href&&<Link href={`/${org}${data.wallet.href}`} className="btn-outline btn-sm">Open wallet</Link>}/>
        <div className="space-y-3 p-4 sm:p-5"><div className="flex items-end justify-between gap-3"><p className="text-2xl font-semibold tracking-tight">{formatMoney(t?.walletFunded,cur)}</p><Badge tone="green">{num(t?.walletFundingPct)}% of contract</Badge></div>
          <ProgressBar value={t?.walletFundingPct||0} tone="green"/>
          <p className="text-[13px] muted">{formatMoney(t?.walletRemaining,cur)} still to set aside{data?.wallet?.balance!=null?`. The wallet holds ${formatMoney(data.wallet.balance,data.wallet.currency)}.`:'.'}</p>
          {(data?.wallet?.transactions||[]).length>0&&<div className="divide-y divider border-t divider">{data.wallet.transactions.slice(0,3).map((x:any)=><div key={x.id} className="flex items-center gap-2 py-2 text-[13px]"><Badge tone={x.reversedAt?'slate':'blue'}>{x.reversedAt?'Reversed':'Set aside'}</Badge><span className="min-w-0 flex-1 truncate muted">{x.note||x.actorName}</span><span className="font-semibold tabular-nums">{formatMoney(Math.abs(x.amountBase ?? x.amount),cur)}</span></div>)}</div>}
        </div></Card>}
    </div>}

    {!list&&tab==='site'&&<div className="space-y-7">{SITE_GROUPS.map(x=>group(x.label,x.resources))}</div>}

    {!list&&tab==='files'&&<div className="space-y-8">
      {on('documents')&&<div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm muted">Drawings, signed contracts and photos for this job.</p><Link className="btn-primary btn-md" href={`/${org}/library?project=${encodeURIComponent(id)}`}><Icon name="FolderOpen" size={16}/>Open job files</Link></div>}
      {['documents','submittals'].filter(on).map(r=><ResourceTable key={r} org={org} resource={r} embedded fixedProjectId={id}/>)}
    </div>}

    {canEdit&&<RecordForm def={RESOURCE_MAP.projects} open={form==='job'} onClose={()=>setForm(null)} initial={p} refs={refs||{}} org={org}
      submitting={save.isPending} serverErrors={formErrors} onSubmit={values=>save.mutate({kind:'job',values})}/>}
    {canWrite(role,'arInvoices')&&<RecordForm def={RESOURCE_MAP.arInvoices} open={form==='invoice'} onClose={()=>setForm(null)} refs={refs||{}} org={org} defaultProjectId={id} prefill={invoiceDraft}
      submitting={save.isPending} serverErrors={formErrors} onSubmit={values=>save.mutate({kind:'invoice',values})}/>}
    {finance&&<FinanceDrawers org={org} project={p} finance={finance} markup={Number(data?.markup)||0} budgets={g.budgets||[]} budget={!outside&&cost?.budget>0?(finance.costs||[]).reduce((n,r)=>n+r.budget,0)||null:null} variation={variation} setVariation={setVariation} email={emailing} setEmail={setEmailing} releasing={releasing} setReleasing={setReleasing}/>}
    <CloseProjectDrawer org={org} id={id} open={closeOpen} onClose={()=>setCloseOpen(false)} onClosed={()=>refetch()}/>
  </div>;
}
