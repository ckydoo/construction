'use client';
import { taxEnabled } from '@/lib/tax-settings';
import { statusLabel } from '@/lib/labels';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiSend, orgApi } from '@/lib/client';
import { date, pct, num } from '@/lib/format';
import { useDisplayMoney } from '@/components/DisplayCurrencyProvider';
import { Card, CardHead, Button, Icon, Badge, StatusPill, Skeleton, Tabs, ProgressBar, EmptyState } from '@/components/ui';
import ResourceTable from '@/components/ResourceTable';
import RecordDetail from '@/components/RecordDetail';
import JobBudgetReview from '@/components/JobBudgetReview';
import {jobResourceVisible,visibleJobSections} from '@/lib/job-sections';
import CloseProjectDrawer from '@/components/CloseProjectDrawer';
import { RESOURCE_MAP } from '@/lib/resources';
import { canWrite, canDelete, isExternal } from '@/lib/catalog';
import { resourceFullyEnabled, moduleEnabled, visibleRefTargets, hrefVisible } from '@/lib/module-visibility';
import { portalDef } from '@/lib/portal';
import RecordForm, { type RefOptions } from '@/components/RecordForm';
import { useToast } from '@/components/Providers';
import { userMessage } from '@/lib/user-message';
import { withoutIds } from '@/lib/activity-text';
import { jobInvoiceDraft } from '@/lib/job-invoice';
import { localDay } from '@/lib/quote-studio';

export default function ProjectPage(){
  const formatMoney=useDisplayMoney();
  const {org,id}=useParams<{org:string;id:string}>();
  const [tab,setTab]=useState('overview');
  const [closeOpen,setCloseOpen]=useState(false);
  const [form,setForm]=useState<'job'|'invoice'|null>(null);
  const [invoiceDraft,setInvoiceDraft]=useState<Record<string,unknown>|undefined>();
  const [formErrors,setFormErrors]=useState<Record<string,string>|undefined>();
  const qc=useQueryClient(), toast=useToast();
  const {data,isLoading,refetch}=useQuery({queryKey:['project',org,id],queryFn:()=>apiGet(orgApi(org,`projects/${id}`))});
  const {data:meta}:any=useQuery({queryKey:['meta',org],queryFn:()=>apiGet(orgApi(org,'meta'))});
  const p=data?.project, t=data?.totals, g=data?.grouped||{}, cur=data?.currency||'USD';
  const d=data?.display, recordCur=p?.currency||cur;
  const role=meta?.role||'ADMIN';
  const config=meta?.config||{modules:[],resources:[]};
  const on=(id:string)=>jobResourceVisible(config,role,id);
  const mod=(id:string)=>moduleEnabled(config,id);
  const tabs=visibleJobSections(config,role);
  useEffect(()=>{ if(meta&&!tabs.some(x=>x.id===tab)) setTab('overview'); },[meta,tab,tabs]);
  const canEdit=canWrite(role,'projects'), canRemove=canDelete(role);
  const snapshotRows: [string, any][] = ([
    ['Original budget', t?.originalBudget, on('budgets')],
    ['Committed', t?.committed, on('budgets')],
    ['Actual to date', t?.actual, on('budgets')],
    ['Forecast to complete', t?.forecast, on('budgets')],
    ['Approved variations', t?.variations, on('changeOrders')],
    [taxEnabled(config.tax) ? 'Net billed (excl. VAT)' : 'Net billed', t?.billedNet, on('arInvoices')],
    ['Received (cleared receipts)', t?.received, on('payments')||on('arInvoices')],
  ] as [string, any, boolean][]).filter(x=>x[2]).map(([l,v])=>[l,v]);
  const showSnapshot=snapshotRows.length>0;
  const showWallet=mod('wallets')&&hrefVisible(data?.wallet?.href,config);
  const save=useMutation({
    mutationFn:({kind,values}:{kind:'job'|'invoice'|'start';values:Record<string,any>})=>kind==='invoice'
      ?apiSend(orgApi(org,'records/arInvoices'),'POST',values)
      :apiSend(orgApi(org,`records/projects/${id}`),'PATCH',values),
    onSuccess:async(r:any,{kind})=>{
      setForm(null);setFormErrors(undefined);
      toast.push({tone:'success',title:kind==='invoice'?'Draft invoice created':kind==='start'?'Job started':'Job updated',description:kind==='invoice'?`${r?.row?.number||'The invoice'} is under Money. Open it to check and issue it.`:undefined});
      if(kind==='invoice')setTab('money');
      await qc.invalidateQueries();
    },
    onError:(e:any,{kind})=>{
      if(kind!=='start')setFormErrors(e.details&&typeof e.details==='object'?e.details:undefined);
      const details=e.details&&typeof e.details==='object'?Object.values(e.details).filter((v):v is string=>typeof v==='string').join(' '):'';
      toast.push({tone:'error',title:kind==='invoice'?'Could not create the invoice':'Could not update the job',description:details||userMessage(e,'Please try again.')});
    },
  });
  const openForm=(kind:'job'|'invoice')=>{ setFormErrors(undefined); if(kind==='invoice')setInvoiceDraft(jobInvoiceDraft(p,g.arInvoices||[],localDay(),localDay(30))); setForm(kind); };
  const refTargets=useMemo(()=>visibleRefTargets(RESOURCE_MAP.projects,config),[meta]);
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
  const margin=d?.margin ?? (Number(p.contractValue||0)-Number(p.costToDate||0));
  const info:[string,any][]=[
    ['Job code',p.code],
    ...(on('clients')?[['Client',p.clientName||'—']] as [string,any][]:[]),
    ['Contract form',p.contractFlavour],['Location',p.location],['Start date',date(p.startDate)],['Planned completion',date(p.endDate)],
    ...(on('employees')?[['Job manager',p.managerName||'—']] as [string,any][]:[]),
    ['Record currency',recordCur],['Reporting currency',cur],
  ];
  const outside=isExternal(role); // clients and subcontractors never see the builder's costs
  const kpis:[string,string][]=[
    ['Contract value',formatMoney(d?.contractValue ?? p.contractValue,cur)],
    ...(outside?[]:[['Cost to date',formatMoney(d?.costToDate ?? p.costToDate,cur)],
    ['Contract less cost to date (not profit)',formatMoney(margin,cur)]] as [string,string][]),
  ];
  const billedOn=on('arInvoices'), certifiedOn=on('paymentApps');
  if(billedOn||certifiedOn){
    const parts=[billedOn?formatMoney(t?.billed,cur):null,certifiedOn?formatMoney(t?.certified,cur):null].filter(Boolean) as string[];
    kpis.push([billedOn&&certifiedOn?'Billed / certified':billedOn?'Billed':'Certified',parts.join(' / ')]);
  }
  return <div className="space-y-4">
    <div><Link href={`/${org}/m/projects`} className="inline-flex items-center gap-1.5 text-xs font-medium muted hover:text-brand-600"><Icon name="ArrowLeft" size={13}/>All jobs</Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3"><div className="flex items-start gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border divider text-ink-500 dark:text-slate-400"><Icon name="HardHat" size={17}/></span>
        <div><div className="flex flex-wrap items-center gap-2"><h1 className="heading">{p.name}</h1><StatusPill status={p.status}/>{p.health&&<Badge tone={p.health==='ON_TRACK'?'green':p.health==='AT_RISK'?'amber':'red'}>{statusLabel(p.health)}</Badge>}</div>
        <p className="mt-1 text-xs muted">{[p.type,p.location,p.code].filter(Boolean).join(' · ')}</p></div></div>
        <div className="flex flex-wrap gap-2">{canEdit&&['BID','PLANNING'].includes(p.status)&&<Button variant="primary" icon="Rocket" loading={save.isPending&&save.variables?.kind==='start'} onClick={()=>save.mutate({kind:'start',values:{status:'ACTIVE',...(p.startDate?{}:{startDate:localDay()})}})}>Start job</Button>}{on('arInvoices')&&canWrite(role,'arInvoices')&&p.status!=='CLOSED'&&<Button icon="FileText" onClick={()=>openForm('invoice')}>Create invoice</Button>}{canEdit&&p.status!=='CLOSED'&&<Button icon="Pencil" onClick={()=>openForm('job')}>Edit job</Button>}{on('tasks')&&canWrite(role,'tasks')&&<Link href={`/${org}/m/tasks?new=1&project=${encodeURIComponent(id)}`}><Button icon="Plus">Add task</Button></Link>}{on('rfis')&&canWrite(role,'rfis')&&<Link href={`/${org}/m/rfis?new=1&project=${encodeURIComponent(id)}`}><Button icon="Plus">New site query</Button></Link>}{canEdit&&p.status!=='CLOSED'&&<Button variant="outline" icon="Lock" onClick={()=>setCloseOpen(true)}>Close job…</Button>}</div></div>
    </div>
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {kpis.map(([l,v])=><Card key={l} className="p-3.5"><p className="text-xs font-semibold uppercase tracking-wide muted">{l}</p><p className="mt-1.5 text-[18px] font-semibold tabular-nums tracking-tight">{v}</p></Card>)}
    </div>
    {!outside&&Number(d?.costNotIncluded)>0&&<p className="text-sm muted" data-testid="cost-note">Cost to date is a figure typed on this job or its budget. {formatMoney(d.costNotIncluded,cur)} of recorded bills, claims, time and repairs is not in it. Clear the typed figure to use the recorded costs.</p>}
    <Card className="overflow-hidden"><div className="px-4 py-3"><div className="mb-2 flex items-center justify-between"><p className="text-sm font-semibold">Physical progress</p><span className="text-sm font-semibold text-brand-700 dark:text-brand-400">{pct(p.progress)}</span></div><ProgressBar value={p.progress}/></div>
      <div className="grid gap-x-6 gap-y-3 border-t divider px-4 py-3 sm:grid-cols-2 lg:grid-cols-4">{info.map(([l,v])=><div key={l}><p className="text-xs font-semibold uppercase tracking-wide muted">{l}</p><p className="mt-1 truncate text-sm text-ink-800 dark:text-slate-200">{v||'—'}</p></div>)}</div></Card>
    {p.status==='CLOSED'&&<Card className="border-slate-300 bg-slate-50 p-3.5 dark:border-ink-700 dark:bg-ink-950/50"><div className="flex flex-wrap items-center gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border divider text-ink-500 dark:text-slate-300"><Icon name="Lock" size={15}/></span><div className="min-w-0 flex-1"><p className="text-sm font-semibold">Closed{p.closedOn?` on ${date(p.closedOn)}`:''}{p.closureType?` · ${({COMPLETION:'Successful completion',CANCELLATION:'Cancellation',ADMINISTRATIVE:'Administrative closure'} as any)[p.closureType]||p.closureType}`:''}</p>{p.closureNote&&<p className="mt-0.5 text-xs muted">{p.closureNote}</p>}</div><Link href={`/${org}/projects/${id}`} className="text-xs font-medium text-brand-700 hover:underline dark:text-brand-400">Reopen from the jobs list →</Link></div></Card>}
    <Tabs tabs={tabs} active={tab} onChange={setTab}/>
    {tab==='overview'&&<div className="grid gap-4 lg:grid-cols-2">
      {showSnapshot&&<Card><CardHead title="Financial snapshot" subtitle={outside?'Issued invoices only · receipts count once cleared':'Issued invoices only (drafts excluded) · receipts count once cleared · cost matches job profitability'}/>
        <div className="grid grid-cols-2 gap-2.5 p-4">{snapshotRows.map(([l,v])=><div key={l} className="rounded-md border divider bg-slate-50/60 p-3 dark:bg-ink-950/40"><p className="text-xs muted">{l}</p><p className="mt-1 text-sm font-semibold tabular-nums">{formatMoney(v,cur)}</p></div>)}</div></Card>}
      {showWallet&&<Card><CardHead title="Client wallet funding" subtitle="Prepaid client funds set aside for this job" action={data?.wallet?.href&&<Link href={`/${org}${data.wallet.href}`} className="text-xs font-medium text-brand-700 hover:underline dark:text-brand-400">Open wallet →</Link>}/>
        <div className="space-y-3 p-4"><div className="flex items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider muted">Funded from wallet</p><p className="mt-1 text-2xl font-semibold tracking-tight">{formatMoney(t?.walletFunded,cur)}</p></div><Badge tone="green">{num(t?.walletFundingPct)}% of contract</Badge></div>
          <ProgressBar value={t?.walletFundingPct||0} tone="green"/>
          <div className="grid grid-cols-2 gap-3">{[['Contract value',formatMoney(t?.walletTarget||0,cur)],['Remaining to fund',formatMoney(t?.walletRemaining,cur)],['Client',data?.wallet?.clientName||'—'],['Wallet balance',data?.wallet?.balance!==null&&data?.wallet?.balance!==undefined?formatMoney(data.wallet.balance,data.wallet.currency):'—']].map(([l,v])=><div key={String(l)} className="rounded-md border divider bg-slate-50/60 p-3 dark:bg-ink-950/40"><p className="text-xs muted">{l}</p><p className="mt-0.5 truncate text-xs font-semibold tabular-nums">{v}</p></div>)}</div>
          {(data?.wallet?.transactions||[]).length>0&&<div className="border-t divider pt-3"><p className="mb-2 text-xs font-semibold uppercase tracking-wider muted">Recent allocations</p><div className="space-y-1.5">{data.wallet.transactions.slice(0,3).map((x:any)=><div key={x.id} className="flex items-center gap-2 text-xs"><Badge tone={x.reversedAt?'slate':'blue'}>{x.reversedAt?'Reversed':'Allocated'}</Badge><span className="min-w-0 flex-1 truncate muted">{x.note||x.actorName}</span><span className="font-semibold tabular-nums">{formatMoney(Math.abs(x.amountBase ?? x.amount),cur)}</span></div>)}</div></div>}
        </div></Card>}
      {[on('tasks'),on('rfis'),on('punchLists'),on('incidents'),on('changeOrders'),on('documents')].some(Boolean)&&<Card><CardHead title="Delivery status" subtitle="Open and finished items on this job"/>
        <div className="grid grid-cols-2 gap-2.5 p-4">{[['Tasks complete',`${t?.tasksComplete||0} / ${t?.tasksTotal||0}`,on('tasks')],['Open site queries',(g.rfis||[]).filter((x:any)=>x.status!=='CLOSED').length,on('rfis')],['Open snags',(g.punchLists||[]).filter((x:any)=>x.status!=='CLOSED').length,on('punchLists')],['Safety incidents',(g.incidents||[]).length,on('incidents')],['Variations',(g.changeOrders||[]).length,on('changeOrders')],['Documents',(g.documents||[]).length,on('documents')]].filter((x:any)=>x[2]).map(([l,v]:any)=><div key={String(l)} className="flex items-center justify-between rounded-lg border divider px-3 py-2.5"><span className="text-xs muted">{l}</span><span className="text-sm font-semibold tabular-nums">{v}</span></div>)}</div></Card>}
      {p.scope&&<Card className="lg:col-span-2"><CardHead title="Scope of works"/><p className="p-4 text-sm leading-relaxed muted whitespace-pre-line">{withoutIds(p.scope)}</p></Card>}
    </div>}
    {tab==='work'&&<div className="space-y-4">
      {data?.sourceDocument&&<Card className="p-4 space-y-2"><h2 className="font-semibold">Original quotation / BoQ</h2><Link className="text-sm underline" href={data.sourceDocument.href}>{data.sourceDocument.number} · {data.sourceDocument.title}</Link><p className="text-xs muted">These are the source document’s current lines, not a frozen baseline. The proposed cost below was carried over when the job was awarded.</p>{data.sourceDocument.items?.length>0&&<details><summary className="cursor-pointer text-sm">View work breakdown</summary><ul className="mt-2 divide-y divider">{data.sourceDocument.items.map((line:any,i:number)=><li key={i} className="py-2 text-sm"><p>{line.description}</p><p className="muted">{line.qty} {line.unit}</p></li>)}</ul></details>}</Card>}

      {on('budgets')&&<JobBudgetReview key={id} org={org} project={p} meta={meta} budgets={g.budgets||[]} onSaved={()=>refetch()}/>}
      {!on('budgets')&&!outside&&<p className="text-sm muted">Manage the work below. Detailed budgeting is not enabled for your access; you can still use this job.</p>}
      {['tasks','budgets','changeOrders'].filter(on).map(r=><ResourceTable key={r} org={org} resource={r} embedded fixedProjectId={id}/>)}
    </div>}
    {tab==='documents'&&on('documents')&&<div className="space-y-4">
      <Card className="p-4 space-y-2"><h2 className="font-semibold">Files for this job</h2><p className="text-sm muted">Keep BoQs, drawings, signed contracts and approval evidence together. Open a document to see its attachments and revisions.</p><Link className="btn-primary inline-flex" href={`/${org}/library?project=${encodeURIComponent(id)}`}>Open job document vault</Link></Card>
      <ResourceTable org={org} resource="documents" embedded fixedProjectId={id}/>
    </div>}
    {tab==='approvals'&&<div className="space-y-4"><Card className="p-4 text-sm muted">Track only the permits and inspections this job requires. An internal approval is not council approval. Record the authority, reference and conditions, and attach the issued evidence to the permit record.</Card>{['permits','inspections','punchLists','rfis','submittals'].filter(on).map(r=><ResourceTable key={r} org={org} resource={r} embedded fixedProjectId={id}/>)}</div>}
    {tab==='money'&&<div className="space-y-4">{['arInvoices','paymentApps','purchaseOrders','apBills','expenses','contracts'].filter(on).map(r=><ResourceTable key={r} org={org} resource={r} embedded fixedProjectId={id}/>)}</div>}
    {tab==='site'&&<div className="space-y-4">{['dailyLogs','meetings','incidents','toolboxTalks'].filter(on).map(r=><ResourceTable key={r} org={org} resource={r} embedded fixedProjectId={id}/>)}</div>}
    {tab==='team'&&<div className="space-y-4">{['timesheets','crews','equipment'].filter(on).map(r=><ResourceTable key={r} org={org} resource={r} embedded fixedProjectId={id}/>)}</div>}
    {tab==='record'&&<RecordDetail org={org} def={portalDef(RESOURCE_MAP.projects,role)} row={p} open={false} inline onClose={()=>{}}
      refs={refs||{}} canEdit={canEdit} canRemove={canRemove}/>}
    {canEdit&&<RecordForm def={RESOURCE_MAP.projects} open={form==='job'} onClose={()=>setForm(null)} initial={p} refs={refs||{}} org={org}
      submitting={save.isPending} serverErrors={formErrors} onSubmit={values=>save.mutate({kind:'job',values})}/>}
    {canWrite(role,'arInvoices')&&<RecordForm def={RESOURCE_MAP.arInvoices} open={form==='invoice'} onClose={()=>setForm(null)} refs={refs||{}} org={org} defaultProjectId={id} prefill={invoiceDraft}
      submitting={save.isPending} serverErrors={formErrors} onSubmit={values=>save.mutate({kind:'invoice',values})}/>}
    <CloseProjectDrawer org={org} id={id} open={closeOpen} onClose={()=>setCloseOpen(false)} onClosed={()=>refetch()}/>
  </div>;
}
