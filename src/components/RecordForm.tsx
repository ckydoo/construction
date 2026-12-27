'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { statusLabel } from '@/lib/labels';
import * as Lucide from '@/components/lucide';
import { RESOURCE_MAP, type ResourceDef, type Field } from '@/lib/resources';
import { useUnsavedGuard } from './useUnsavedGuard';
import { Button, ConfirmDialog, Drawer, Field as FWrap, Icon, Toggle } from './ui';
import Link from './AppLink';
import SearchSelect from './SearchSelect';
import PayLines from './PayLines';
import { basisOf, normalisePay, PAY_UNIT, startingBasis } from '@/lib/pay-settings';
import LineItemsEditor from './LineItemsEditor';
import { visibleFields, resourceFullyEnabled, type ConfigLike } from '@/lib/module-visibility';
import { useQuery } from '@tanstack/react-query';
import { apiGet, apiSend, orgApi, PAGE_META } from '@/lib/client';
import { financialTotalsPatch, withNetPay, normaliseLines } from '@/lib/financial';
import { validateFields } from '@/lib/field-validation';
import { impossibleEntries, recordInvariantErrors } from '@/lib/record-invariants';
import { taxDefault, taxEnabled, taxVisibleFields } from '@/lib/tax-settings';
import { splitFormFields, completeShortForm, formField, moreSummary, newRecordDefaults, FORM_LAYOUTS } from '@/lib/simple-forms';
import { localDay } from '@/lib/quote-studio';
import { allowedStatusOptions } from '@/lib/workflow';
import { canRead, canWrite, isFullAccess, STAFF_DEPARTMENTS } from '@/lib/catalog';

/** Figures that deliveries and supplier payments also update. A form left open must not put an old one back. */
const UPDATED_BY_OTHERS: Record<string,string[]> = { inventory:['quantityOnHand','stockValue','status'], apBills:['amountPaid','status'], purchaseOrders:['status'] };

/** Forms that start with a blank line to type in, and forms that take the client or currency from the job. */
const LINES_FIRST=['arInvoices','purchaseOrders'], JOB_FILLS=['arInvoices','purchaseOrders','apBills'];

export type RefOptions = Record<string,{value:string;label:string}[]>;

export function initialValues(def:ResourceDef, row?:any, defaultProjectId?:string, tax?:unknown){
  const v:Record<string,any>={};
  for(const f of def.fields){
    const cur = row?.[f.key];
    v[f.key] = cur!==undefined&&cur!==null ? cur : (f.defaultValue ?? (f.type==='tags'?[]:''));
  }
  if(!row && def.fields.some(f=>f.key==='vatPct')) v.vatPct=taxDefault(tax);
  if(def.fields.some(f=>f.key==='projectId') && !v.projectId && defaultProjectId) v.projectId=defaultProjectId;
  if(def.statusOptions&&!v.status) v.status=def.statusOptions[0];
  return v;
}

export default function RecordForm({def,open,onClose,onSubmit,initial,refs,defaultProjectId,submitting,serverErrors,org,reviewOnly=false,prefill}:{
  def:ResourceDef; open:boolean; onClose:()=>void; onSubmit:(v:Record<string,any>)=>void;
  initial?:any; refs:RefOptions; defaultProjectId?:string; submitting?:boolean; serverErrors?:Record<string,string>; org:string; reviewOnly?:boolean; prefill?:Record<string,unknown>;
}){
  const [values,setValues]=useState<Record<string,any>>({});
  const [errors,setErrors]=useState<Record<string,string>>({});
  const formRef=useRef<HTMLFormElement>(null);
  const focusPending=useRef(false);
  const [moreOpen,setMoreOpen]=useState(false);
  const [filledClient,setFilledClient]=useState('');
  const isNew=!initial&&!reviewOnly;
  const [touched,setTouched]=useState(false);
  const guard=useUnsavedGuard(open&&touched,onClose);
  const {data:meta}:any=useQuery({queryKey:['meta',org],queryFn:()=>apiGet(orgApi(org,PAGE_META))});
  const config:ConfigLike|undefined=meta?.config;
  // Until workspace settings arrive, keep every non-hidden field visible. A
  // blank fallback config would hide required ref fields such as Job / project.
  // Staff become the manager of a job they add, and most of them cannot open staff records to pick one.
  const ownJob=def.id==='projects'&&!!meta?.role&&!isFullAccess(meta.role)&&(isNew||!canRead(meta.role,'employees'));
  const fields=useMemo(()=>(config?visibleFields(def,config):taxVisibleFields(def.fields, undefined).filter(f=>!f.hidden)).filter(f=>!ownJob||f.key!=='manager'),[def,config,ownJob]);
  const formSession=useRef({open:false,waitingForTax:false,taxEdited:false});
  useEffect(()=>{
    if(!open){ formSession.current.open=false; setTouched(false); return; }
    if(!formSession.current.open){
      formSession.current={open:true,waitingForTax:!initial && meta?.config?.tax===undefined,taxEdited:false};
      const start={...initialValues(def,initial,defaultProjectId,meta?.config?.tax),...(isNew?newRecordDefaults(def.id,localDay):{}),...prefill};
      if(isNew){
        const base=meta?.org?.baseCurrency;
        if(base&&!prefill?.currency&&def.fields.some(f=>f.key==='currency'&&f.options?.includes(base))) start.currency=base;
        // One blank line is ready to type in.
        if(LINES_FIRST.includes(def.id)&&!(Array.isArray(start.items)&&start.items.length)) start.items=[{description:'',detail:'',qty:1,unitPrice:0,total:0}];
      }
      setValues(start); setFilledClient('');
      if(isNew&&start.projectId&&!prefill?.clientId) void fillFromJob(String(start.projectId));
      setMoreOpen(!!initial||!!prefill?.items);
      setErrors({});
    } else if(formSession.current.waitingForTax && meta?.config?.tax!==undefined){
      formSession.current.waitingForTax=false;
      if(!formSession.current.taxEdited && def.fields.some(f=>f.key==='vatPct'))
        setValues(v=>({...v,vatPct:taxDefault(meta.config.tax)}));
    }
  },[open,initial,def,defaultProjectId,meta?.config?.tax,prefill]);
  // Someone new starts with the way the company pays; anyone saved before this choice existed is paid monthly.
  useEffect(()=>{ if(open&&def.id==='employees'&&meta&&!values.payBasis) setValues(v=>({...v,payBasis:startingBasis(initial,normalisePay(meta.config?.pay))})); },[open,def.id,meta,values.payBasis,initial]);
  useEffect(()=>{ if(serverErrors){focusPending.current=true;setErrors(serverErrors);} },[serverErrors]);
  const set=(k:string,v:any)=>{ setTouched(true); if(k==='vatPct') formSession.current.taxEdited=true; setValues(s=>{
    const next={...s,[k]:v};
    if(def.id==='tasks'&&(k==='plannedStart'||k==='plannedEnd')){ const a=String(next.plannedStart||''),b=String(next.plannedEnd||''); const ok=(x:string)=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&!Number.isNaN(new Date(`${x}T00:00:00Z`).valueOf()); if(ok(a)&&ok(b)){ const days=Math.round((Date.parse(`${b}T00:00:00Z`)-Date.parse(`${a}T00:00:00Z`))/86400000)+1; if(days>=1) next.duration=days; } }
    // Show the same amounts the server works out from the lines when it saves.
    if(k==='items'||(k==='vatPct'&&Array.isArray(next.items))) Object.assign(next,financialTotalsPatch(def.id,next,normaliseLines(next.items)));
    if(def.id==='payRuns'&&['grossPay','deductions','items'].includes(k)) return withNetPay(def.id,{...next,netPay:''});
    return next;
  }); setErrors(e=>{const n={...e};delete n[k];return n;}); };
  const submit=(e:React.FormEvent)=>{
    e.preventDefault();
    const sent=isNew?completeShortForm(def.id,values):values;
    const err=validateFields({fields}, sent).errors;
    // Same guardrails the server applies, run before anything is inserted —
    // an invalid task is never optimistically added to the list.
    const invariants={...recordInvariantErrors(def.id, sent, initial?.status),...impossibleEntries(def.id, sent, initial||undefined)};
    for(const k of Object.keys(invariants)) if(!(k in err)) err[k]=invariants[k];
    if(def.id==='payments'&&isNew&&!sent.direction) err.direction='Choose money in or money out.';
    focusPending.current=true;setErrors(err); if(Object.keys(err).length) return;
    const payload=Object.fromEntries(Object.entries(sent).filter(([k])=>fields.some(f=>f.key===k)));
    if(initial&&!reviewOnly){ const opened=initialValues(def,initial); for(const k of UPDATED_BY_OTHERS[def.id]||[]) if(payload[k]===opened[k]) delete payload[k]; }
    onSubmit(payload);
  };
  // The parts of the chosen job, so a cost can be put against the right one. Jobs with a single part have nothing to choose.
  const jobId=String(values.projectId||'');
  const {data:parts}=useQuery<{sections:string[]}>({queryKey:['jobSections',org,jobId],queryFn:()=>apiGet(orgApi(org,`projects/${encodeURIComponent(jobId)}/sections`)),enabled:open&&!!jobId&&def.fields.some(f=>f.key==='section'),staleTime:60_000,retry:false});
  const sections=jobId?parts?.sections||[]:[];
  const grouped=useMemo(()=>splitFormFields(def.id,fields.filter(f=>f.key!=='section'||sections.length||values.section),{direction:values.direction}),[def.id,fields,values.direction,values.section,sections.length]);
  const moreHasErrors=grouped.more.some(f=>!!errors[f.key]);
  useEffect(()=>{ if(moreHasErrors) setMoreOpen(true); },[moreHasErrors,errors]);
  useEffect(()=>{
    if(!open||!focusPending.current||!Object.keys(errors).length)return;
    if(moreHasErrors&&!moreOpen)return;
    const frame=requestAnimationFrame(()=>{
      const form=formRef.current;if(!form)return;
      const field=Array.from(form.querySelectorAll<HTMLElement>('[data-field-key]')).find(el=>!!errors[el.dataset.fieldKey||'']);
      const control=field?.querySelector<HTMLElement>('input:not([disabled]),select:not([disabled]),textarea:not([disabled]),button:not([disabled]),[tabindex="0"]');
      const target=control||form.querySelector<HTMLElement>('[role="alert"]');
      target?.focus({preventScroll:true});target?.scrollIntoView({block:'nearest',behavior:'auto'});
      focusPending.current=false;
    });
    return ()=>cancelAnimationFrame(frame);
  },[errors,open,moreHasErrors,moreOpen]);
  // Choosing the order or the bill fills in what is still empty: job, supplier, and what is left to receive or pay.
  async function fillFrom(from:string,key:string,id:string){
    try{
      const {values:draft}:any=await apiGet(orgApi(org,`linked-draft?from=${from}&to=${def.id}&id=${encodeURIComponent(id)}`));
      const empty=(v:any)=>v===undefined||v===null||v===''||(Array.isArray(v)&&!v.some((l:any)=>String(l?.description||'').trim()||Number(l?.total)));
      setValues(s=>s[key]!==id?s:{...s,...Object.fromEntries(Object.entries(draft).filter(([k,v])=>!empty(v)&&(empty(s[k])||(from!=='requisitions'&&['direction','currency'].includes(k)))))});
    }catch{ /* the person can still type the details */ }
  }
  // A job already says who the client is and which currency it is priced in.
  async function fillFromJob(id:string){
    if(!JOB_FILLS.includes(def.id)) return;
    try{
      const {row:job}:any=await apiGet(orgApi(org,`records/projects/${encodeURIComponent(id)}`));
      const currency=job?.currency&&def.fields.some(f=>f.key==='currency'&&f.options?.includes(job.currency))?{currency:job.currency}:{};
      const client=def.id==='arInvoices'&&fields.some(f=>f.key==='clientId')?String(job?.clientId||''):'';
      setValues(s=>s.projectId!==id?s:{...s,...currency,...(def.id==='arInvoices'?{clientId:client}:{})});
      if(!client){ setFilledClient(''); return; }
      const {options}:any=await apiGet(orgApi(org,`records/clients?mode=refs&ids=${encodeURIComponent(client)}`));
      setFilledClient(options?.[0]?.label||'');
    }catch{ setFilledClient(''); /* the client can still be chosen under More details */ }
  }
  // A new client or supplier can be added by typing the name.
  // An invoice belongs to a job. A new company has none yet, so say where one comes from.
  const quotesOn=!!config&&!!meta?.role&&resourceFullyEnabled(config,'estimates')&&canWrite(meta.role,'estimates');
  const noJob=<span className="block space-y-1.5"><span className="block">{quotesOn?'There is no job to invoice yet. If the client accepted a quotation, open it and press “Client accepted”. That sets up the job and the deposit invoice.':'There is no job to invoice yet. Add the job first.'}</span>
    <Link href={quotesOn?`/${org}/m/estimates`:`/${org}/m/projects?new=1`} onMouseDown={e=>e.preventDefault()} className="inline-block py-1 font-semibold text-brand-800 underline dark:text-brand-300">{quotesOn?'Open quotations':'Add a job'}</Link></span>;
  const canAdd=(f:Field)=>!reviewOnly&&['clientId','vendorId'].includes(f.key)&&!!meta?.role&&canWrite(meta.role,f.ref||'')&&meta?.billing?.writable!==false;
  async function addRef(f:Field,name:string){
    const {row}:any=await apiSend(orgApi(org,`records/${f.ref}`),'POST',{name});
    return {value:String(row.id),label:String(row.title||name)};
  }
  function choose(f:Field,x:string){
    set(f.key,x);
    if(f.key==='clientId') setFilledClient('');
    if(f.key==='projectId'&&def.fields.some(x=>x.key==='section')) set('section','');
    if(f.key==='projectId'&&isNew){ if(x) void fillFromJob(x); else setFilledClient(''); }
    if(!x||initial||reviewOnly) return;
    if(def.id==='goodsReceipts'&&f.key==='purchaseOrderId') void fillFrom('purchaseOrders',f.key,x);
    if(def.id==='apBills'&&f.key==='purchaseOrderId') void fillFrom('purchaseOrders',f.key,x);
    if(def.id==='purchaseOrders'&&f.key==='requisitionId') void fillFrom('requisitions',f.key,x);
    if(def.id==='payments'&&f.key==='apBillId') void fillFrom('apBills',f.key,x);
  }
  function renderField(raw:Field){
    const f={...formField(def.id,raw)};
    if(f.key==='projectId'&&filledClient) f.hint=`The client is filled in: ${filledClient}`;
    if(def.id==='employees'&&f.key==='basicSalary'){ f.label=`Pay for one ${PAY_UNIT[basisOf(values)]}`; f.hint='Before deductions.'; }
    if(isNew&&def.id==='arInvoices'&&f.key==='dueDate'&&values.dueDate===localDay(30)) f.hint='30 days from today';
    // A label would press the list's first button, so the pay list has a heading instead.
    if(def.id==='payRuns'&&f.type==='items') return <div key={f.key} data-field-key={f.key} role="group" aria-label={f.label} className="sm:col-span-2"><p className="label">{f.label}</p>{control(f)}{errors[f.key]&&<p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors[f.key]}</p>}</div>;
    return <FWrap key={f.key} fieldKey={f.key} label={f.label} required={f.required} error={errors[f.key]} hint={f.hint} wide={f.wide||f.type==='tags'||f.type==='items'}>{control(f)}</FWrap>;
  }

  function control(f:Field){
    const v=values[f.key];
    const money=['','USD'].includes(String(values.currency||''))?'$':String(values.currency);
    const common=`input ${errors[f.key]?'border-red-400 focus:ring-red-400/30':''}`;
    if(f.key==='section') return <select className="select" value={v??''} onChange={e=>set(f.key,e.target.value)}><option value="">Not given</option>{Array.from(new Set([...sections,...(v?[String(v)]:[])])).map(o=><option key={o} value={o}>{o}</option>)}</select>;
    switch(f.type){
      case 'textarea': return <textarea className={`${common} min-h-[76px] resize-y py-2`} value={v??''} onChange={e=>set(f.key,e.target.value)} placeholder={f.placeholder||`Enter ${f.label.toLowerCase()}`}/>;
      case 'select': { const options = f.key==='status' ? allowedStatusOptions(def.id, String((def.id==='payments'&&initial?.status)||(v??'')), f.options||[], initial?.direction) : (f.options||[]); return <select className={`select ${errors[f.key]?'border-red-400':''}`} value={v??''} onChange={e=>set(f.key,e.target.value)}><option value="">Select…</option>{options.map(o=><option key={o} value={o}>{f.key==='direction'?(o==='RECEIPT'?'Money in':'Money out'):statusLabel(o)}</option>)}</select>; }
      case 'ref': {
        const opts=refs[f.ref||'']||[];
        return <SearchSelect org={org} resource={f.ref||''} value={v??''} onChange={x=>choose(f,x)}
          label={f.label} placeholder={`Search ${(RESOURCE_MAP[f.ref||'']?.singular||f.label).toLowerCase()} by name or number…`}
          initialLabel={opts.find(o=>o.value===v)?.label} onCreate={canAdd(f)?name=>addRef(f,name):undefined} createNoun={(RESOURCE_MAP[f.ref||'']?.singular||'').toLowerCase()} whenEmpty={def.id==='arInvoices'&&f.key==='projectId'?noJob:undefined}/>;
      }
      case 'boolean': return <div className="flex h-9 items-center"><Toggle checked={!!v} onChange={x=>set(f.key,x)} label={v?'Yes':'No'}/></div>;
      case 'tags': return <input className={common} value={Array.isArray(v)?v.join(', '):v??''} onChange={e=>set(f.key,e.target.value)} placeholder="Comma separated tags"/>;
      case 'items': if(def.id==='payRuns') return <PayLines value={v} onChange={lines=>set(f.key,lines)} currency={String(values.currency||'USD')} pay={normalisePay(config?.pay)} start={String(values.periodStart||'')} end={String(values.periodEnd||'')} timeSheets={!canRead(meta?.role||'','timesheets')||!config||!resourceFullyEnabled(config,'timesheets')?'none':isFullAccess(meta?.role||'')||STAFF_DEPARTMENTS[meta?.role||'']?.includes('timesheets')?'all':'some'} staffOrg={canRead(meta?.role||'','employees')&&!!config&&resourceFullyEnabled(config,'employees')?org:undefined}/>;
        return <LineItemsEditor value={v} onChange={lines=>set(f.key,lines)} delivery={def.id==='goodsReceipts'}
        stockOrg={def.id==='goodsReceipts'&&config&&resourceFullyEnabled(config,'inventory')&&canRead(meta?.role||'','inventory')?org:undefined}
        showTax={taxEnabled(config?.tax)} currency={String(values.currency||'USD')} vatPct={Number(values.vatPct)||0} markupPct={Number(values.markup)||0}/>;
      case 'date': return <input className={common} type="date" value={v??''} onChange={e=>set(f.key,e.target.value)}/>;
      case 'datetime': return <input className={common} type="datetime-local" value={v??''} onChange={e=>set(f.key,e.target.value)}/>;
      case 'number': case 'currency': case 'percent': return <div className="relative"><input className={`${common} ${f.type==='percent'?'pr-8':f.type==='currency'?(money==='$'?'pl-8':'pl-12'):''}`} type="number" step={f.integer?1:'any'} min={f.min} max={f.max} value={v??''} onChange={e=>set(f.key,e.target.value===''?'':Number(e.target.value))} placeholder={f.placeholder||'0'}/>{f.type==='currency'&&<span className="absolute left-3 top-2.5 text-xs muted">{money}</span>}{f.type==='percent'&&<span className="absolute right-3 top-2 text-xs muted">%</span>}</div>;
      default: return <input className={common} type={f.type==='email'?'email':f.type==='phone'?'tel':'text'} value={v??''} onChange={e=>set(f.key,e.target.value)} placeholder={f.placeholder||`Enter ${f.label.toLowerCase()}`}/>;
    }
  }
  return <><Drawer open={open} onClose={guard.requestClose} title={`${initial?'Edit':'New'} ${(def.id==='payments'?'payment':def.singular).toLowerCase()}`} subtitle={reviewOnly?'Nothing is saved yet. You review the details in the next step.':initial?`${initial.number} · changes take effect when you save`:(FORM_LAYOUTS[def.id]?.note||'Start with the basics. Add the rest at any time.')}
    footer={<div className="record-form-footer flex items-center justify-between"><p className="text-xs muted"><span className="text-red-500">*</span> Required field</p><div className="record-form-actions flex gap-2"><Button onClick={guard.requestClose}>Cancel</Button><Button variant="primary" onClick={submit as any} loading={submitting} icon={reviewOnly?undefined:'Save'}>{reviewOnly?'Review':initial?'Save changes':values.status==='DRAFT'?'Save draft':def.id==='payments'?'Save payment':`Create ${def.singular.toLowerCase()}`}</Button></div></div>}>
    <form ref={formRef} noValidate onSubmit={submit} className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4 py-4 sm:grid-cols-2">
      {Object.keys(errors).length>0&&<div role="alert" tabIndex={-1} className="rounded-md border border-red-300 p-3 text-sm text-red-700 sm:col-span-2"><p className="font-semibold">Complete the required information before continuing.</p><ul className="mt-1 list-disc pl-4">{Object.entries(errors).map(([key,message])=><li key={key}>{message}{def.fields.some(f=>f.key===key&&f.type==='ref')&&!fields.some(f=>f.key===key)?' Enable the linked module in Settings, or ask an administrator.':''}</li>)}</ul></div>}
      {grouped.main.map(renderField)}
      {grouped.more.length>0&&<details className="rounded-lg border divider sm:col-span-2" open={moreOpen} onToggle={e=>setMoreOpen(e.currentTarget.open)}>
        <summary className="cursor-pointer px-3.5 py-3.5 text-sm font-semibold">More details <span className="ml-1 font-normal muted">{moreSummary(def.id,grouped)}</span></summary>
        <div className="space-y-5 px-3.5 pb-4 pt-1">{grouped.groups.map(g=><section key={g.label||'more'}>
          {g.label&&<h3 className="mb-3 text-sm font-semibold">{g.label}</h3>}
          <div className="grid gap-4 sm:grid-cols-2">{g.fields.map(renderField)}</div>
        </section>)}</div>
      </details>}
    </form>
  </Drawer><ConfirmDialog {...guard.dialog}/></>;
}
