'use client';
import { takeOver } from '@/lib/doc-client';
import { opensAsClaim } from '@/lib/job-finance';
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import * as Lucide from '@/components/lucide';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { RESOURCE_MAP, type ResourceDef } from '@/lib/resources';
import { columnChoices, columnLabel, firstColumnLabel, hasTotals, isLate, listColumns, listViews, numberFirst, outstandingOf, shownStatus, type ListColumn, type ListSummary } from '@/lib/list-views';
import { emailState } from '@/lib/document-email';
import ActionMenu, { type MenuAction } from './ActionMenu';
import { AREA_ACTIONS } from './AreaTabs';
import { LinkedStep, nextSteps } from './LinkedNext';
import { canRead, canCreate, canWrite, canDelete, canCapability } from '@/lib/catalog';
import { resourceFullyEnabled, visibleRefTargets, visibleColumns, visibleFields } from '@/lib/module-visibility';
import { apiGet, apiSend, orgApi } from '@/lib/client';
import { userMessage } from '@/lib/user-message';
import { statusLabel } from '@/lib/labels';
import { money as baseMoney, num, dayMonth } from '@/lib/format';
import { useDisplayMoney } from './DisplayCurrencyProvider';
import { Button, Icon, Badge, StatusPill, Skeleton, EmptyState, Card, ConfirmDialog, ProgressBar } from './ui';
import { useToast } from './Providers';
import { portalDef } from '@/lib/portal';
import RecordForm, { type RefOptions } from './RecordForm';
import RecordDetail from './RecordDetail';
import ConvertFlow from './ConvertFlow';
import { CONVERTIBLE_RESOURCE_IDS } from '@/lib/conversion-chain';
import SearchSelect from './SearchSelect';
import ReceiptAllocationForm from './ReceiptAllocationForm';
import { allowedStatusOptions, allowedWorkflowActions, workflowRule } from '@/lib/workflow';
import { useRouter } from 'next/navigation';
import { usePlatformPublic } from '@/lib/use-platform-public';

type ListData = { rows:any[]; total:number; page:number; pages:number; pageSize:number };
const PAGE_SIZE=25;
const isoToday=()=>new Date().toISOString().slice(0,10);
const refLabel=(def:ResourceDef,key:string,row:any,refs:RefOptions)=>{
  if(key==='vendorId'&&!row[key]&&row.supplierName) return String(row.supplierName);
  const f=def.fields.find(x=>x.key===key);
  return f?.type==='ref'?(refs[f.ref||'']||[]).find(o=>o.value===row[key])?.label||'':String(row[key]??'');
};

function Cell({def,col,row,refs,org,refsLoading}:{def:ResourceDef;col:string;row:any;refs:RefOptions;org:string;refsLoading?:boolean}){
  const formatMoney=useDisplayMoney();
  const f=def.fields.find(x=>x.key===col);
  const v=col==='outstanding'&&def.id==='arInvoices'?outstandingOf(row):def.id==='projects'&&col==='contractValue'?row.contractTotal??row[col]:row[col];
  if(col==='number') return <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-ink-600 dark:bg-ink-800 dark:text-slate-300">{v||'—'}</span>;
  // A bill can name a supplier who is not in the supplier list yet.
  if(!v&&col==='vendorId'&&row.supplierName) return <span className="line-clamp-2 break-words" title={String(row.supplierName)}>{row.supplierName}</span>;
  if(v===null||v===undefined||v==='') return <span className="muted">—</span>;
  if(col==='status') return <span className="inline-flex flex-wrap gap-1.5"><StatusPill status={shownStatus(def.id,row,isoToday())}/>{def.id==='projects'&&row.health&&!['ON_TRACK','ON_HOLD'].includes(row.health)&&!['CLOSED','COMPLETED'].includes(row.status)&&<Badge tone={row.health==='AT_RISK'?'amber':'red'}>{statusLabel(row.health)}</Badge>}</span>;
  if(col==='outstanding') return <span className="tabular-nums">{formatMoney(v,row.currency||'USD')}</span>;
  if(col==='direction') return <span>{v==='RECEIPT'?'Money in':v==='PAYMENT'?'Money out':statusLabel(v)}</span>;
  if(!f){
    if(col===def.titleKey) return <span className="line-clamp-2 break-words font-medium text-ink-900 dark:text-white" title={String(v)}>{v}</span>;
    return <span className="block truncate">{String(v)}</span>;
  }
  if(f.type==='currency') return <span className={`tabular-nums ${row.status==='VOID'?'muted line-through':''}`} title={`Original amount: ${baseMoney(v,row.currency||'USD')}`}>{formatMoney(v,row.currency||'USD')}</span>;
  if(f.type==='number') return <span className="tabular-nums">{num(v)}</span>;
  if(f.type==='percent') return <div className="flex min-w-[90px] items-center justify-end gap-2"><span className="w-8 text-right text-xs tabular-nums">{Math.round(Number(v)||0)}%</span><div className="w-12"><ProgressBar value={v}/></div></div>;
  if(f.type==='date'){ const late=!hasTotals(def.id)&&isLate(def.id,row,isoToday())&&['deliveryDate','plannedEnd'].includes(col); return <span className={`whitespace-nowrap ${late?'font-medium text-red-700 dark:text-red-300':''}`}>{dayMonth(v)}{late&&<span className="block text-xs">Overdue</span>}</span>; }
  if(f.type==='boolean') return v?<Badge tone="green">Yes</Badge>:<Badge tone="slate">No</Badge>;
  if(f.type==='tags') return <div className="flex gap-1">{(Array.isArray(v)?v:[v]).slice(0,2).map((t:string)=><Badge key={t} tone="blue">{t}</Badge>)}</div>;
  if(f.type==='ref'){
    const label=(refs[f.ref||'']||[]).find(o=>o.value===v)?.label;
    // While the row-scoped label lookups are in flight, render a placeholder
    // instead of raw truncated ids (important on slow 3G/4G links).
    if(!label && refsLoading) return <span className="inline-block h-3.5 w-16 animate-pulse rounded bg-slate-200 align-middle dark:bg-ink-700" aria-label="Loading…" title="Loading…"/>;
    // A record can name something this person may not open. Never show its internal id.
    if(!label) return <span className="muted">Not available</span>;
    if(f.key==='projectId') return <Link href={`/${org}/projects/${encodeURIComponent(String(v))}`} onClick={e=>e.stopPropagation()} title={label} className="line-clamp-2 break-words hover:underline">{label}</Link>;
    return <span title={label} className="line-clamp-2 break-words">{label}</span>;
  }
  if(f.key==='health') return <Badge tone={v==='ON_TRACK'?'green':v==='AT_RISK'?'amber':'red'}>{statusLabel(v)}</Badge>;
  if(f.type==='textarea') return <span className="block truncate muted">{String(v)}</span>;
  if(col===def.titleKey) return <span title={String(v)} className="line-clamp-2 break-words font-medium text-ink-900 dark:text-white">{String(v)}</span>;
  return <span className="block truncate">{statusLabel(v)}</span>;
}

export default function ResourceTable({org,resource,embedded=false,fixedProjectId,initialOpenId,initialNew=false,initialSend=false,initialProjectId}:{
  org:string; resource:string; embedded?:boolean; fixedProjectId?:string; initialOpenId?:string|null; initialNew?:boolean; initialSend?:boolean; initialProjectId?:string;
}){
  const formatMoney=useDisplayMoney();
  const qc=useQueryClient(); const toast=useToast(); const router=useRouter(); const {demo}=usePlatformPublic();
  const [page,setPage]=useState(1), [qInput,setQInput]=useState(''), [q,setQ]=useState('');
  const [status,setStatus]=useState('ALL'), [projectFilter,setProjectFilter]=useState(fixedProjectId||(!initialNew&&initialProjectId)||'ALL');
  const [sort,setSort]=useState(''), [dir,setDir]=useState<'asc'|'desc'>('desc');
  const [selected,setSelected]=useState<Set<string>>(new Set());
  const [formOpen,setFormOpen]=useState(false), [editing,setEditing]=useState<any>(null), [detailRow,setDetailRow]=useState<any>(null);
  const [confirm,setConfirm]=useState<{ids:string[];label:string}|null>(null);
  const [convertRow,setConvertRow]=useState<any>(null);
  const [receiptOpen,setReceiptOpen]=useState(false);
  const [view,setView]=useState('all'), [filterOpen,setFilterOpen]=useState(false), [selecting,setSelecting]=useState(false);
  const [sendId,setSendId]=useState<string|null>(null), [nextRow,setNextRow]=useState<any>(null), [receiptFor,setReceiptFor]=useState<any>(null);
  const [startWith,setStartWith]=useState<Record<string,unknown>|undefined>();
  const [slot,setSlot]=useState<HTMLElement|null>(null);
  const [extraCols,setExtraCols]=useState<string[]>([]);
  const colsKey=`myla:columns:${org}:${resource}`;
  useEffect(()=>{ setSlot(embedded?null:document.getElementById(AREA_ACTIONS)); setView('all'); setSelecting(false);
    try{ const saved=JSON.parse(localStorage.getItem(colsKey)||'[]'); setExtraCols(Array.isArray(saved)?saved.map(String):[]); }catch{ setExtraCols([]); }
  },[resource,embedded,colsKey]);
  const [serverErrors,setServerErrors]=useState<Record<string,string>|undefined>();

  const {data:meta,error:metaError,refetch:reloadMeta}:any=useQuery({queryKey:['meta',org],queryFn:()=>apiGet(orgApi(org,'meta'))});
  const role=meta?.role||'ADMIN';
  const def=useMemo(()=>portalDef(RESOURCE_MAP[resource],role),[resource,role]);
  const config=meta?.config||{modules:[],resources:[]};
  const canEdit=canWrite(role,resource), canAdd=canCreate(role,resource), canRemove=canDelete(role);
  const enabled=!meta||resourceFullyEnabled(config,resource);
  const quoteStudio=resource==='estimates';
  const newLabel=quoteStudio?'Open Quote Studio':`New ${def?.singular.toLowerCase()}`;
  const openNewRecord=(start?:Record<string,unknown>)=>{ setServerErrors(undefined); setStartWith(start); if(quoteStudio) router.push(`/${org}/quotes/new`); else { setEditing(null); setFormOpen(true); } };
  const openEditRecord=(row:any)=>{ setServerErrors(undefined); if(opensAsClaim(resource,row)) router.push(`/${org}/projects/${encodeURIComponent(row.projectId)}/claim?editing=${encodeURIComponent(row.id)}`); else if(quoteStudio) router.push(`/${org}/quotes/${encodeURIComponent(row.id)}/edit`); else { setEditing(row); setFormOpen(true); } };
  const refTargets=useMemo(()=>visibleRefTargets(def||({fields:[],columns:[]} as any),config).filter(r=>canRead(role,r)),[def,meta,role]);
  const {data:refs,isLoading:refsInitLoading}=useQuery<RefOptions>({ queryKey:['refs',org,resource], queryFn:async()=>{
    const entries=await Promise.all(refTargets.map(async r=>{ try{const d=await apiGet(orgApi(org,`records/${r}?mode=refs&limit=25`));return [r,d.options];}catch{return [r,[]];} }));
    return Object.fromEntries(entries);
  }, enabled:!!def&&!!meta, staleTime:60_000 });
  useEffect(()=>{const t=setTimeout(()=>{setQ(qInput);setPage(1);},280);return()=>clearTimeout(t);},[qInput]);
  useEffect(()=>{setSelected(new Set());},[resource,page,q,status,projectFilter,view]);

  const listKey=['records',org,resource,{page,q,view,status,projectId:projectFilter,sort,dir}];
  const url=orgApi(org,`records/${resource}?${new URLSearchParams({page:String(page),pageSize:String(PAGE_SIZE),q,view:view==='all'?'':view,status,projectId:projectFilter,sort,dir}).toString()}`);
  const {data,error:listError,isLoading,isFetching,refetch}=useQuery<ListData>({queryKey:listKey,queryFn:()=>apiGet(url),enabled:!!def&&enabled,placeholderData:(p:any)=>p});
  const views=def?listViews(resource):[];
  const {data:summary}=useQuery<ListSummary>({queryKey:['records',org,resource,'summary',{q,status,projectId:projectFilter}],enabled:!!def&&enabled&&(views.length>0||hasTotals(resource)),placeholderData:(p:any)=>p,
    queryFn:()=>apiGet(orgApi(org,`records/${resource}?mode=summary&${new URLSearchParams({q,status,projectId:projectFilter}).toString()}`))});
  const rows=data?.rows||[];
  // Resolve labels for the IDs actually on screen. This keeps large linked
  // registers accurate without loading every option into the browser.
  const rowRefValues=useMemo(()=>{
    const fields=visibleFields(def||({fields:[],columns:[]} as any),config);
    const out:Record<string,string[]>={};
    for(const target of refTargets){
      const keys=fields.filter(f=>f.type==='ref'&&f.ref===target).map(f=>f.key);
      const ids=Array.from(new Set(rows.flatMap(r=>keys.map(k=>String(r[k]||'')).filter(Boolean))));
      if(projectFilter!=='ALL'&&target==='projects') ids.push(projectFilter);
      if(ids.length) out[target]=Array.from(new Set(ids)).slice(0,150);
    }
    return out;
  },[def,refTargets,rows,projectFilter]);
  const {data:rowRefs,isLoading:rowRefsLoading}=useQuery<RefOptions>({queryKey:['rowRefs',org,resource,rowRefValues],queryFn:async()=>{
    const entries=await Promise.all(Object.entries(rowRefValues).map(async ([target,ids])=>{
      try{const d=await apiGet(orgApi(org,`records/${target}?mode=refs&ids=${encodeURIComponent(ids.join(','))}`));return [target,d.options] as const;}
      catch{return [target,[]] as const;}
    }));
    return Object.fromEntries(entries);
  },enabled:!!def&&enabled&&Object.keys(rowRefValues).length>0,staleTime:60_000});
  const mergedRefs:RefOptions=useMemo(()=>{
    const out:RefOptions={};
    for(const target of refTargets){
      const map=new Map<string,string>();
      for(const o of refs?.[target]||[]) map.set(o.value,o.label);
      for(const o of rowRefs?.[target]||[]) map.set(o.value,o.label);
      out[target]=Array.from(map,([value,label])=>({value,label}));
    }
    return out;
  },[refTargets,refs,rowRefs]);

  useEffect(()=>{ if(initialNew){ if(resource==='estimates') router.replace(`/${org}/quotes/new`); else { const read=takeOver<Record<string,unknown>>(resource); setStartWith(read?.value); setEditing(null); setServerErrors(undefined); setFormOpen(true); } } },[initialNew,resource,org,router]);
  useEffect(()=>{
    if(!initialOpenId) return;
    // Every project opens its full 360° page; the side drawer is for registers.
    if(resource==='projects'){ router.replace(`/${org}/projects/${encodeURIComponent(initialOpenId)}`); return; }
    if(quoteStudio){ router.replace(`/${org}/quotes/${encodeURIComponent(initialOpenId)}${initialSend?'?send=1':''}`); return; }
    const found=rows.find(r=>r.id===initialOpenId);
    if(found) setDetailRow(found);
    else apiGet(orgApi(org,`records/${resource}/${initialOpenId}`)).then(d=>setDetailRow(d.row)).catch(()=>toast.push({tone:'error',title:'Could not open the record',description:'Please refresh and try again.'}));
  },[initialOpenId,resource,org,router]); // eslint-disable-line

  const refsLoading=refsInitLoading||rowRefsLoading;
  const invalidate=()=>{ const wide=['goodsReceipts','payments','purchaseOrders'].includes(resource)?[org]:[org,resource]; /* these also update stock, orders or bills */ qc.invalidateQueries({queryKey:['record',...wide]}); qc.invalidateQueries({queryKey:['records',...wide]}); qc.invalidateQueries({queryKey:['related',org]}); qc.invalidateQueries({queryKey:['convert',org]}); qc.invalidateQueries({queryKey:['meta',org]}); };
  const createMut=useMutation({ mutationFn:(values:any)=>apiSend(orgApi(org,`records/${resource}`),'POST',values),
    onMutate:async(values:any)=>{
      await qc.cancelQueries({queryKey:['records',org,resource]});
      const prev=qc.getQueryData(listKey);
      const temp={...values,id:`tmp-${Date.now()}`,number:'New…',title:String(values[def.titleKey]||`New ${def.singular}`),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),_optimistic:true};
      qc.setQueryData(listKey,(old:any)=>old?{...old,rows:[temp,...old.rows],total:old.total+1}:old);
      return {prev};
    },
    onError:(e:any,_v,ctx:any)=>{ if(ctx?.prev)qc.setQueryData(listKey,ctx.prev); const fieldErrors=e.details && typeof e.details==='object' ? Object.values(e.details).filter((v):v is string=>typeof v==='string').join(' ') : ''; toast.push({tone:'error',title:'Could not create record',description:fieldErrors || userMessage(e, 'We couldn’t create that record. Please try again.')}); setServerErrors(e.details); },
    onSuccess:(r:any)=>{ setFormOpen(false); setEditing(null); setServerErrors(undefined); toast.push({tone:'success',title:`${def.singular} created`,description:`${r.row.title} · ${r.row.number}`}); if(r.warning) toast.push({tone:'warning',title:`Check this ${def.singular.toLowerCase().replace(/^supplier /,'')}`,description:r.warning}); },
    onSettled:invalidate });
  const updateMut=useMutation({ mutationFn:({id,values}:any)=>apiSend(orgApi(org,`records/${resource}/${id}`),'PATCH',values),
    onMutate:async({id,values}:any)=>{
      await qc.cancelQueries({queryKey:['records',org,resource]});
      const prev=qc.getQueryData(listKey);
      qc.setQueryData(listKey,(old:any)=>old?{...old,rows:old.rows.map((r:any)=>r.id===id?{...r,...values,title:String(values[def.titleKey]??r.title)}:r)}:old);
      setDetailRow((d:any)=>d?.id===id?{...d,...values}:d);
      return {prev};
    },
    onError:(e:any,_v,ctx:any)=>{ if(ctx?.prev)qc.setQueryData(listKey,ctx.prev); if(editing) setServerErrors(e.details); const details=e.details && typeof e.details==='object' ? Object.values(e.details).filter((v):v is string=>typeof v==='string').join(' ') : ''; toast.push({tone:'error',title:'Could not save changes',description:details || userMessage(e, 'We couldn’t save those changes. Please try again.')}); },
    onSuccess:async(r:any)=>{
      // Server-side calculations can change totals beyond the submitted fields.
      // Replace optimistic values with the authoritative row before confirming.
      if(r?.row){
        qc.setQueryData(['record',org,resource,r.row.id],(old:any)=>old?{...old,row:r.row}:undefined);
        qc.setQueriesData({queryKey:['records',org,resource]},(old:any)=>old?.rows?{...old,rows:old.rows.map((item:any)=>item.id===r.row.id?r.row:item)}:old);
        setDetailRow((d:any)=>d?.id===r.row.id?r.row:d);
      }
      await qc.invalidateQueries({queryKey:['records',org,resource]});
      if(!editing)toast.push({tone:'success',title:`${def.singular} updated`}); else {setFormOpen(false);setEditing(null);toast.push({tone:'success',title:'Changes saved'});} if(r?.warning) toast.push({tone:'warning',title:`Check this ${def.singular.toLowerCase().replace(/^supplier /,'')}`,description:r.warning}); setServerErrors(undefined);
    },
    onSettled:invalidate });
  const deleteMut=useMutation({ mutationFn:(id:string)=>apiSend(orgApi(org,`records/${resource}/${id}`),'DELETE'),
    onMutate:async(id:string)=>{ await qc.cancelQueries({queryKey:['records',org,resource]}); const prev=qc.getQueryData(listKey);
      qc.setQueryData(listKey,(old:any)=>old?{...old,rows:old.rows.filter((r:any)=>r.id!==id),total:Math.max(0,old.total-1)}:old); return {prev}; },
    onError:(e:any,_v,ctx:any)=>{if(ctx?.prev)qc.setQueryData(listKey,ctx.prev);toast.push({tone:'error',title:'Could not delete',description:userMessage(e, 'We couldn’t delete that item. Please try again.')});},
    onSuccess:()=>{setDetailRow(null);toast.push({tone:'success',title:`${def.singular} deleted`});}, onSettled:invalidate });
  const bulkMut=useMutation({ mutationFn:(ids:string[])=>apiSend(orgApi(org,`records/${resource}/bulk`),'DELETE',{ids}),
    onMutate:async(ids:string[])=>{await qc.cancelQueries({queryKey:['records',org,resource]});const prev=qc.getQueryData(listKey);
      qc.setQueryData(listKey,(old:any)=>old?{...old,rows:old.rows.filter((r:any)=>!ids.includes(r.id)),total:Math.max(0,old.total-ids.length)}:old);return {prev};},
    onError:(e:any,_v,ctx:any)=>{setConfirm(null);if(ctx?.prev)qc.setQueryData(listKey,ctx.prev);toast.push({tone:'error',title:'Could not delete selected items',description:userMessage(e, 'We couldn’t delete the selected items. Please try again.')});},
    onSuccess:(_d,v:string[])=>{setSelected(new Set());setConfirm(null);toast.push({tone:'success',title:`Deleted ${v.length} records`});},onSettled:invalidate });

  if(metaError||listError)return <Card className="p-5 space-y-3"><p role="alert">This register could not be loaded. Existing records have not been removed.</p><Button onClick={()=>{refetch();reloadMeta();}}>Retry loading records</Button></Card>;
  if(!def) return <Card><EmptyState title="This page isn’t available" description="The link may be out of date. Go back to your dashboard and choose a section from there."/></Card>;
  if(meta&&!enabled) return <Card><EmptyState icon="Lock" title="This section is switched off" description={`${def.label} is not part of your current workspace. An owner or admin can switch it on in Settings → Sections.`} action={<Link href={`/${org}/settings`}><Button variant="primary" icon="Settings">Open settings</Button></Link>}/></Card>;

  const shown=visibleFields(def,config);
  const cols=listColumns(def,shown,visibleColumns(def,config),{hideJob:!!fixedProjectId,extra:extraCols});
  const typeOf=(c:string)=>c==='outstanding'?'currency':def.fields.find(x=>x.key===c)?.type;
  const numericCols=new Set(cols.map(c=>c.key).filter(c=>['currency','number','percent'].includes(typeOf(c)||'')));
  const isText=(c:string)=>c!=='status'&&c!=='direction'&&!['date','boolean','tags','select'].includes(typeOf(c)||'text');
  const allSelected=rows.length>0&&rows.every(r=>selected.has(r.id));
  const toggleAll=()=>setSelected(s=>{const n=new Set(s);if(allSelected)rows.forEach(r=>n.delete(r.id));else rows.forEach(r=>n.add(r.id));return n;});
  const toggleOne=(id:string)=>setSelected(s=>{const n=new Set(s);n.has(id)?n.delete(id):n.add(id);return n;});
  const csvHref=orgApi(org,`records/${resource}?mode=csv&${new URLSearchParams({q,view:view==='all'?'':view,status,projectId:projectFilter}).toString()}`);
  const itemCsvHref=orgApi(org,`records/${resource}?mode=csv-items&${new URLSearchParams({q,view:view==='all'?'':view,status,projectId:projectFilter}).toString()}`);
  const projectOpts=mergedRefs.projects||[];
  const openRow=(r:any)=>{
    if(resource==='projects'){router.push(`/${org}/projects/${encodeURIComponent(r.id)}`);return;}
    if(quoteStudio){router.push(`/${org}/quotes/${encodeURIComponent(r.id)}`);return;}
    setDetailRow(r);
  };

  const filtered=!!q||status!=='ALL'||view!=='all'||(projectFilter!=='ALL'&&!fixedProjectId);
  const extraFilters=(status!=='ALL'?1:0)+(projectFilter!=='ALL'&&!fixedProjectId?1:0);
  const clearFilters=()=>{setQInput('');setQ('');setStatus('ALL');setView('all');setProjectFilter(fixedProjectId||'ALL');setPage(1);};
  const pickExtra=(key:string)=>setExtraCols(list=>{ const next=list.includes(key)?list.filter(x=>x!==key):[...list,key]; try{localStorage.setItem(colsKey,JSON.stringify(next));}catch{/* the choice still holds for this visit */} return next; });
  const standard=listColumns(def,shown,visibleColumns(def,config),{hideJob:!!fixedProjectId});
  const choices=columnChoices(def,shown).filter(f=>!standard.some(c=>c.key===f.key||c.second===f.key)&&f.key!=='projectId');
  const papers=numberFirst(resource);
  const totals=hasTotals(resource)?Object.entries(summary?.totals?.[view]||{}):[];

  const listMenu:MenuAction[]=[
    ...(canCapability(role,'exports')?[{label:'Export to a spreadsheet',icon:'Download',href:csvHref,download:true},
      ...(def.fields.some(f=>f.type==='items'&&!f.hidden)?[{label:'Export line items',icon:'FileSpreadsheet',href:itemCsvHref,download:true}]:[])]:[]),
    ...(choices.length?[{label:'Add columns',icon:'Table',items:choices.map(f=>({label:f.label,checked:extraCols.includes(f.key),keepOpen:true,onSelect:()=>pickExtra(f.key)}))}]:[]),
    ...(canRemove?[{label:selecting?'Stop selecting':'Select several to delete',icon:'CheckSquare',onSelect:()=>{setSelecting(v=>!v);setSelected(new Set());}}]:[]),
    {label:'Refresh',icon:'RefreshCw',onSelect:()=>{refetch();}},
  ];
  const changeStatus=(row:any,to:string)=>updateMut.mutate({id:row.id,values:{status:to,...(resource==='tasks'&&to==='COMPLETE'?{progress:100}:{})}});
  const rowMenu=(row:any):MenuAction[]=>{
    const current=String(row.status||def.statusOptions?.[0]||''), waiting=workflowRule(resource)?.pending.includes(current);
    const next=canEdit?nextSteps(resource,row,role,config):[];
    const steps:MenuAction[]=!canEdit||!def.statusOptions?[]:waiting
      ?allowedWorkflowActions(resource,current,role).map(a=>({label:a.label,onSelect:()=>changeStatus(row,a.to)}))
      :allowedStatusOptions(resource,current,def.statusOptions,row.direction).filter(x=>x!==current).map(x=>({label:statusLabel(x),onSelect:()=>changeStatus(row,x)}));
    return [
      {label:'Open',icon:'ArrowRight',onSelect:()=>openRow(row)},
      ...next.map(n=>({label:n.label,icon:n.icon,onSelect:()=>setNextRow({row,next:n})})),
      ...(canEdit&&resource==='arInvoices'&&['ISSUED','OVERDUE','PARTIALLY_PAID'].includes(current)?[{label:'Record payment',icon:'Banknote',onSelect:()=>setReceiptFor(row)}]:[]),
      ...(canEdit&&['arInvoices','estimates'].includes(resource)&&emailState(resource,current)!=='no'?[{label:'Email to client',icon:'Send',onSelect:()=>{if(quoteStudio){router.push(`/${org}/quotes/${encodeURIComponent(row.id)}?send=1`);return;}setSendId(row.id);setDetailRow(row);}}]:[]),
      ...(canEdit?[{label:'Edit',icon:'Pencil',onSelect:()=>openEditRecord(row)}]:[]),
      ...(steps.length?[{label:waiting?'Decide':'Change status',icon:'CircleDot',items:steps}]:[]),
      ...(canEdit&&CONVERTIBLE_RESOURCE_IDS.has(resource)?[{label:'Convert to…',icon:'ArrowRightLeft',onSelect:()=>setConvertRow(row)}]:[]),
      ...(canRemove?[{label:'Delete',icon:'Trash2',danger:true,onSelect:()=>setConfirm({ids:[row.id],label:row.title||row.number})}]:[]),
    ];
  };
  const nameOf=(row:any)=>String(row[def.titleKey]||row.title||'Untitled');
  const cell=(row:any,key:string)=><Cell def={def} col={key} row={row} refs={mergedRefs} org={org} refsLoading={refsLoading}/>;
  const empty=<EmptyState compact icon={def.icon} title={filtered?'No matching records':`No ${def.label.toLowerCase()} yet`}
    description={filtered?'Try a different search or clear your filters.':canAdd?`Create your first ${def.singular.toLowerCase()} to get started${demo?', or load demo data to look around':''}.`:'They appear here as soon as there are any.'}
    action={filtered?<Button onClick={clearFilters}>Clear filters</Button>:canAdd?<div className="flex gap-2"><Button variant="primary" icon="Plus" onClick={()=>openNewRecord()}>{newLabel}</Button>{demo&&<Link href={`/${org}/settings?tab=data`}><Button icon="Database">Load demo data</Button></Link>}</div>:undefined}/>;
  const main=!canAdd?null:resource==='payments'
    ?<ActionMenu label="Record a payment" title="Record a payment" text="Record payment" icon="Plus" variant={embedded?'outline':'primary'} items={[
      {label:'Money in, from a client',icon:'ArrowDownRight',onSelect:()=>setReceiptOpen(true)},
      {label:'Money out, to a supplier',icon:'ArrowUpRight',onSelect:()=>openNewRecord({direction:'PAYMENT'})}]}/>
    :<Button variant={embedded?'outline':'primary'} size={embedded?'sm':'md'} icon="Plus" aria-label={newLabel} data-testid="list-new" onClick={()=>openNewRecord()}><span className={embedded?'':'hidden sm:inline'}>{newLabel}</span></Button>;
  const pill=(id:string,label:string,short:string|undefined,count:number|undefined)=><button key={id} type="button" aria-pressed={view===id} onClick={()=>{setView(id);setPage(1);}}
    className={`flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] font-medium transition ${view===id?'bg-slate-100 font-semibold text-ink-900 dark:bg-ink-800 dark:text-white':'muted hover:text-ink-900 dark:hover:text-white'}`}>
    {short?<><span className="sm:hidden">{short}</span><span className="hidden sm:inline">{label}</span></>:label}{count!==undefined&&<span className="tabular-nums">{count}</span>}</button>;

  return <div className="space-y-4">
    {slot&&main&&createPortal(main,slot)}
    {embedded?<div className="flex items-center justify-between gap-3"><h2 className="text-[17px] font-semibold text-ink-900 dark:text-white">{def.label}</h2>{main}</div>
    :<div className={slot?'sr-only':'flex flex-wrap items-start justify-between gap-3'}><div><h1 className="own-title page-title">{def.label}</h1><p className="mt-1 text-[15px] muted">{def.description}</p></div>{!slot&&main}</div>}

    <div className="flex flex-wrap items-center gap-2">
      {views.length>0&&<div role="group" aria-label="Quick filters" className="area-tabs -mx-1 flex min-w-0 max-w-full gap-1 overflow-x-auto px-1">
        {pill('all','All',undefined,summary?.all)}{views.map(x=>pill(x.id,x.label,x.short,summary?.counts?.[x.id]))}
      </div>}
      <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
        <div className="relative min-w-0 flex-1 sm:w-60 sm:flex-none"><Lucide.Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input aria-label={`Search ${def.label.toLowerCase()}`} className="input pl-9" value={qInput} onChange={e=>setQInput(e.target.value)} placeholder="Search"/></div>
        {(def.statusOptions||(def.projectScoped&&!fixedProjectId))&&<Button icon="ListFilter" aria-expanded={filterOpen} onClick={()=>setFilterOpen(v=>!v)}>Filter{extraFilters>0&&<span className="rounded-full bg-ink-900 px-1.5 text-xs text-white dark:bg-white dark:text-ink-900">{extraFilters}</span>}</Button>}
        <ActionMenu label={`More for ${def.label.toLowerCase()}`} title={def.label} items={listMenu} testId="list-menu"/>
      </div>
    </div>
    {(filterOpen||extraFilters>0)&&<div className="flex flex-wrap items-center gap-2">
      {def.statusOptions&&<select aria-label="Filter by status" className="select w-auto min-w-[150px]" value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}><option value="ALL">All statuses</option>{def.statusOptions.map(s=><option key={s} value={s}>{statusLabel(s)}</option>)}</select>}
      {def.projectScoped&&!fixedProjectId&&canRead(role,'projects')&&<div className="w-[240px] min-w-[180px]"><SearchSelect org={org} resource="projects" label="Filter by job"
        value={projectFilter==='ALL'?'':projectFilter} onChange={v=>{setProjectFilter(v||'ALL');setPage(1);}}
        placeholder="All jobs" pageSize={25}
        initialLabel={projectOpts.find(o=>o.value===projectFilter)?.label}/></div>}
      {extraFilters>0&&<Button variant="ghost" size="sm" icon="X" onClick={clearFilters}>Clear</Button>}
    </div>}
    {selecting&&<div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 dark:bg-ink-900">
      <span className="text-[13px] font-semibold">{selected.size?`${selected.size} selected`:'Choose the records to delete'}</span>
      {canRemove&&selected.size>0&&<Button variant="ghost" size="sm" icon="Trash2" className="text-red-700 dark:text-red-300" onClick={()=>setConfirm({ids:[...selected],label:selected.size===1?rows.find(r=>selected.has(r.id))?.title||'record':`${selected.size} ${def.label.toLowerCase()}`})}>Delete selected</Button>}
      <Button variant="ghost" size="sm" onClick={()=>{setSelecting(false);setSelected(new Set());}}>Done</Button>
    </div>}

    <Card className="overflow-hidden">
      <div className="divide-y divider md:hidden" data-testid="mobile-record-cards">
        {isLoading&&!data?Array.from({length:4},(_,i)=><div key={i} className="p-4"><Skeleton className="h-10"/></div>):rows.length===0?empty:rows.map(r=>{
          const person=papers&&cols.find(c=>typeOf(c.key)==='ref'), who=person?refLabel(def,person.key,r,mergedRefs):'';
          const amount=cols.find(c=>typeOf(c.key)==='currency'), when=cols.find(c=>typeOf(c.key)==='date');
          const side=!papers&&cols.find(c=>c.key!=='status'&&c.key!==amount?.key&&c.key!==when?.key&&(refLabel(def,c.key,r,mergedRefs)||(c.second&&refLabel(def,c.second,r,mergedRefs))));
          const detail=papers?[r.number,when&&r[when.key]&&`${when.label==='Due'?'due ':''}${dayMonth(r[when.key])}`]:[side&&(refLabel(def,side.key,r,mergedRefs)||refLabel(def,side.second||'',r,mergedRefs)),when&&r[when.key]&&dayMonth(r[when.key])];
          return <div key={r.id} className={`flex items-center gap-2 ${r._optimistic?'opacity-60':''}`}>
            {selecting&&<input type="checkbox" aria-label={`Select ${nameOf(r)}`} checked={selected.has(r.id)} onChange={()=>toggleOne(r.id)} className="ml-4 h-5 w-5 accent-brand-500"/>}
            <button type="button" className="flex min-h-[68px] min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left" onClick={()=>selecting?toggleOne(r.id):openRow(r)}>
              <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-semibold text-ink-900 dark:text-white">{who||nameOf(r)}</span><span className="mt-0.5 block truncate text-[13px] muted">{detail.filter(Boolean).map(x=>statusLabel(x)).join(' · ')||r.number}</span></span>
              <span className="flex shrink-0 flex-col items-end gap-1">{amount&&r[amount.key]!=null&&r[amount.key]!==''&&<span className="text-[15px] font-semibold">{cell(r,amount.key)}</span>}{r.status&&cell(r,'status')}</span>
            </button></div>;})}
        {totals.map(([currency,t])=><div key={currency} className="flex items-center justify-between px-4 py-3 text-[13px]"><span className="font-semibold">Outstanding</span><span className="font-semibold tabular-nums">{formatMoney(t.outstanding,currency)}</span></div>)}
      </div>
      <div className="relative hidden overflow-x-auto md:block">
        <table className="w-full min-w-[640px] border-collapse">
          <thead><tr className="border-b divider">
            {selecting&&<th className="w-10 px-3 py-3"><input type="checkbox" aria-label="Select all on this page" checked={allSelected} onChange={toggleAll} className="h-4 w-4 accent-brand-500"/></th>}
            {[{key:papers?'number':def.titleKey,label:firstColumnLabel(resource)} as ListColumn,...cols].map((c,i)=><th key={c.key} aria-sort={sort===c.key?(dir==='asc'?'ascending':'descending'):undefined} className={`list-th ${numericCols.has(c.key)?'text-right':'text-left'}`}>
              {c.key==='outstanding'&&resource==='arInvoices'?columnLabel(def,c):<button className="inline-flex items-center gap-1 hover:text-ink-900 dark:hover:text-white" onClick={()=>{const key=i===0&&!papers?'title':c.key;if(sort===key)setDir(d=>d==='asc'?'desc':'asc');else{setSort(key);setDir('asc');}setPage(1);}}>
                {columnLabel(def,c)}{sort===(i===0&&!papers?'title':c.key)&&<Icon name={dir==='asc'?'ChevronUp':'ChevronDown'} size={13}/>}
              </button>}</th>)}
            <th className="w-14"><span className="sr-only">Actions</span></th>
          </tr></thead>
          <tbody className="divide-y divider">
            {isLoading&&!data?Array.from({length:6}).map((_,i)=><tr key={i}>{Array.from({length:cols.length+2}).map((__,j)=><td key={j} className="list-td"><Skeleton className={`h-4 ${j===0?'w-40':'w-20'}`}/></td>)}</tr>):
            rows.length===0?<tr><td colSpan={cols.length+3}>{empty}</td></tr>:
            rows.map(r=><tr key={r.id} onClick={()=>selecting?toggleOne(r.id):openRow(r)} className={`group cursor-pointer transition hover:bg-slate-50 dark:hover:bg-ink-800/60 ${r._optimistic?'opacity-60':''}`}>
              {selecting&&<td className="px-3" onClick={e=>e.stopPropagation()}><input type="checkbox" aria-label={`Select ${nameOf(r)}`} checked={selected.has(r.id)} onChange={()=>toggleOne(r.id)} className="h-4 w-4 accent-brand-500"/></td>}
              <td className="list-td list-name"><button type="button" className="block w-full text-left" onClick={e=>{e.stopPropagation();selecting?toggleOne(r.id):openRow(r);}}><span className="line-clamp-2 break-words font-semibold text-ink-900 dark:text-white" title={papers?undefined:nameOf(r)}>{papers?r.number||nameOf(r):nameOf(r)}</span><span className="mt-0.5 block truncate text-[13px] muted" title={papers?nameOf(r):undefined}>{papers?nameOf(r):r.number}</span></button></td>
              {cols.map(c=><td key={c.key} className={`list-td ${numericCols.has(c.key)?'text-right':isText(c.key)?'list-text':''}`}>
                {!c.second?cell(r,c.key):refLabel(def,c.key,r,mergedRefs)||refsLoading&&r[c.key]?<>{cell(r,c.key)}{r[c.second]&&(refsLoading||typeOf(c.second)!=='ref'||refLabel(def,c.second,r,mergedRefs))&&<div className="mt-0.5 text-[13px] muted">{cell(r,c.second)}</div>}</>:cell(r,c.second)}
              </td>)}
              <td className="pr-3 text-right" onClick={e=>e.stopPropagation()}>{!r._optimistic&&<ActionMenu variant="ghost" label={`Actions for ${r.number||nameOf(r)}`} title={nameOf(r)} items={rowMenu(r)}/>}</td>
            </tr>)}
            {rows.length>0&&totals.map(([currency,t],i)=><tr key={currency} className="font-semibold text-ink-900 dark:text-white">
              {selecting&&<td/>}<td className="list-td">{i===0?'Total':''}{totals.length>1&&<span className="ml-1 font-normal muted">{currency}</span>}</td>
              {cols.map(c=><td key={c.key} className="list-td text-right tabular-nums">{c.key==='total'?formatMoney(t.total,currency):c.key==='outstanding'?formatMoney(t.outstanding,currency):''}</td>)}<td/>
            </tr>)}
          </tbody>
        </table>
      </div>
      {(data?.pages||1)>1&&<div className="flex flex-wrap items-center justify-between gap-3 border-t divider px-4 py-2.5">
        <p className="text-[13px] muted">{`${(page-1)*PAGE_SIZE+1} to ${Math.min(page*PAGE_SIZE,data?.total||0)} of ${data?.total||0}`}</p>
        <div className="flex items-center gap-1.5"><Button size="sm" variant="ghost" disabled={page<=1} onClick={()=>setPage(p=>p-1)} icon="ChevronLeft">Previous</Button><Button size="sm" variant="ghost" disabled={page>=(data?.pages||1)} onClick={()=>setPage(p=>p+1)}>Next<Icon name="ChevronRight" size={14}/></Button></div>
      </div>}
    </Card>

    {canEdit&&!quoteStudio&&<RecordForm def={def} open={formOpen&&!!meta} prefill={editing?undefined:startWith} onClose={()=>{setFormOpen(false);setEditing(null);setStartWith(undefined);}} initial={editing} refs={mergedRefs} defaultProjectId={fixedProjectId || initialProjectId} org={org}
      submitting={createMut.isPending||updateMut.isPending} serverErrors={serverErrors}
      onSubmit={(values)=>editing?updateMut.mutate({id:editing.id,values}):createMut.mutate(values)}/>}
    {detailRow&&<RecordDetail org={org} def={def} row={detailRow} key={detailRow.id} initialSend={(initialSend&&detailRow.id===initialOpenId)||sendId===detailRow.id} open={!!detailRow} onClose={()=>{setDetailRow(null);setSendId(null);}} refs={mergedRefs} canEdit={canEdit} canRemove={canRemove}
      onEdit={()=>{if(detailRow){ const target=detailRow; setDetailRow(null); openEditRecord(target); }}} onDelete={()=>setConfirm({ids:[detailRow.id],label:detailRow.title})}/>}
    {resource==='payments'&&<ReceiptAllocationForm org={org} open={receiptOpen} onClose={()=>setReceiptOpen(false)}/>}
    {receiptFor&&<ReceiptAllocationForm org={org} open onClose={()=>setReceiptFor(null)} initialInvoice={receiptFor}/>}
    {nextRow&&<LinkedStep key={`${nextRow.row.id}:${nextRow.next.target}`} org={org} resource={resource} row={nextRow.row} next={nextRow.next} refs={mergedRefs} onDone={()=>setNextRow(null)}/>}
    {convertRow&&<ConvertFlow org={org} resource={resource} row={convertRow} open={!!convertRow} onClose={()=>setConvertRow(null)}/>}
    <ConfirmDialog open={!!confirm} onClose={()=>setConfirm(null)} loading={bulkMut.isPending||deleteMut.isPending}
      title={`Delete ${confirm?.label||'record'}?`} description="If something else still uses it, it will be kept. Otherwise it leaves this list, and you can bring it back from Settings, under Data tools."
      onConfirm={()=>{if(!confirm)return;setConfirm(null);if(confirm.ids.length===1)deleteMut.mutate(confirm.ids[0]);else bulkMut.mutate(confirm.ids);}}/>
  </div>;
}
