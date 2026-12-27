'use client';
import { statusLabel } from '@/lib/labels';
import { useEffect, useMemo, useState } from 'react';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Lucide from '@/components/lucide';
import { apiGet, apiSend, orgApi } from '@/lib/client';
import { userMessage } from '@/lib/user-message';
import { COMPANY_TYPES, COMPANY_SIZES, OFFERED_QUALIFIERS, isOfferedModule, ROLES, ROLE_RULES, STARTER_MODULE_IDS, SOLO_MODULE_IDS, canRead, canWrite, canDelete, canCapability, isFullAccess } from '@/lib/catalog';
import { CURRENCY_CODES, CURRENCY_LABELS, normaliseCurrencyConfig, switchCurrencyBase, toBase } from '@/lib/currency';
import { resourceFullyEnabled } from '@/lib/module-visibility';
import { PLANS, planModuleIds, isPlanId } from '@/lib/billing-plans';
import { usePlatformPublic } from '@/lib/use-platform-public';
import { Card, CardHead, Button, Icon, Badge, Field, Tabs, Toggle, Skeleton, ConfirmDialog, EmptyState } from '@/components/ui';
import { useToast } from '@/components/Providers';
import Link from '@/components/AppLink';
import {MobileActionTile} from '@/components/MobileDesign';
import DeletedRecords from '@/components/DeletedRecords';
import NotificationSettings from '@/components/NotificationSettings';
import CompanyControls from '@/components/CompanyControls';
import { date, num, money } from '@/lib/format';
import { normalisePay, PAY_BASES } from '@/lib/pay-settings';

const CAP_LABELS:Record<string,string> = {
  'records.create':'Add records','records.update':'Edit records','records.delete':'Delete records',
  'files.upload':'Attach files','files.delete':'Remove files','comments.create':'Add comments',
  'exports':'Download CSV','settings.view':'See settings','settings.manage':'Change settings',
  'users.manage':'Manage people','project360':'See the whole job','integrity':'Check links',
  'wallet.read':'See client money','wallet.topup':'Add client money','wallet.allocate':'Put money on a job','wallet.refund':'Refund client money',
};
const TABS=[{id:'general',label:'General'},{id:'branding',label:'Document branding'},{id:'currency',label:'Currencies'},{id:'modules',label:'Sections'},{id:'users',label:'Users & roles'},{id:'setup',label:'Company profile'},{id:'data',label:'Data tools'},{id:'notifications',label:'Notifications'},{id:'system',label:'Plan & audit'},{id:'company',label:'Company controls'}];
const roleLabel=(id:string)=>ROLES.find(r=>r.id===id)?.label||statusLabel(id);
const SECTION_GROUP_ORDER=['Overview','Clients & quotes','Jobs & sites','Materials & suppliers','Staff & wages','Safety & quality','Money & invoices','Reports & extras','Specialist modules','Company setup','Settings'];

export default function SettingsPage(){
  const {org}=useParams<{org:string}>(); const qc=useQueryClient(); const toast=useToast();
  const pathname=usePathname(); const router=useRouter();
  const usersPage=pathname===`/${org}/users`;
  const [selectedTab,setTab]=useState('general');
  // Links such as /settings?tab=branding open the right section.
  useEffect(()=>{const t=new URLSearchParams(window.location.search).get('tab');if(t&&/^[a-z]+$/.test(t))setTab(t);},[]);
  const tab=usersPage?'users':selectedTab;
  const [mobileSection,setMobileSection]=useState(false);
  const {demo}=usePlatformPublic();
  const {data:meta,isLoading}:any=useQuery({queryKey:['meta-settings',org],queryFn:()=>apiGet(orgApi(org,'meta?scope=settings'))});
  const [form,setForm]=useState<any>({}); const [companyForm,setCompanyForm]=useState<any>({}); const [saving,setSaving]=useState(false);
  const [invite,setInvite]=useState<any>({name:'',email:'',role:'VIEWER',entityId:'',staffEmployeeId:'',projectId:'',temporaryPassword:''});
  const [type,setType]=useState(''), [size,setSize]=useState(''), [quals,setQuals]=useState<string[]>([]);
  const [confirm,setConfirm]=useState<null|{title:string;desc:string;action:string;body?:any;method?:'PATCH'|'POST'}>(null);
  const [busy,setBusy]=useState(false); const [msg,setMsg]=useState('');
  const [csv,setCsv]=useState(''); const [csvResource,setCsvResource]=useState('clients');
  const config=meta?.config||{modules:[],resources:[]};
  const csvDefs=(meta?.resources||[]).filter((r:any)=>resourceFullyEnabled(config,r.id));
  const [currencyForm,setCurrencyForm]=useState<any>(null);
  const [payForm,setPayForm]=useState({basis:'MONTHLY',weekHours:'44',overtimeRate:'1.5'});
  const [taxForm,setTaxForm]=useState<{enabled:boolean;rate:string}>({enabled:false,rate:''});
  const [fxExample,setFxExample]=useState('1000');
  useEffect(()=>{
    const requested = new URLSearchParams(window.location.search).get('tab');
    if(requested==='users'&&!usersPage){router.replace(`/${org}/users`);return;}
    if (requested && TABS.some(t => t.id === requested)) {setTab(requested);setMobileSection(true);}
  },[org,router,usersPage]);
  useEffect(()=>{ if(meta){
    const first=(meta.resources||[]).find((r:any)=>resourceFullyEnabled(meta.config,r.id));
    if(first&&!resourceFullyEnabled(meta.config,csvResource)) setCsvResource(first.id);
    setForm({name:meta.org.name,legalName:meta.org.legalName||'',regNumber:meta.org.regNumber||'',country:meta.org.country,baseCurrency:meta.org.baseCurrency,headcount:meta.org.headcount||''});
    setType(meta.org.companyType||'GENERAL_CONTRACTOR');setSize(meta.org.size||'SMALL');
    setCurrencyForm(normaliseCurrencyConfig(meta.org.currency, meta.org.baseCurrency));
    setCompanyForm(meta.org.company||{});
    const pay=normalisePay(meta.config?.pay);setPayForm({basis:pay.basis,weekHours:String(pay.weekHours),overtimeRate:String(pay.overtimeRate)});
    setTaxForm({enabled:meta.config?.tax?.enabled===true,rate:meta.config?.tax?.rate ? String(meta.config.tax.rate) : ''});
  } },[meta]);
  const grouped=useMemo(()=>{const g:Record<string,any[]>={};for(const m of (meta?.modules||[]).filter((m:any)=>isOfferedModule(m.id)))(g[m.group]||=[]).push(m);
    const ordered:Record<string,any[]>={};for(const name of SECTION_GROUP_ORDER)if(g[name])ordered[name]=g[name];
    for(const [name,mods] of Object.entries(g))if(!ordered[name])ordered[name]=mods;return ordered;},[meta]);
  const openJobs=(meta?.jobAccess?.jobs||[]).filter((j:any)=>!j.closed);
  const jobsOf=(employeeId?:string|null)=>{const ids=new Set((meta?.jobAccess?.links||[]).filter((l:any)=>employeeId&&l.employeeId===employeeId).map((l:any)=>l.projectId));return (meta?.jobAccess?.jobs||[]).filter((j:any)=>ids.has(j.id));};
  const caps:string[]=meta?.permissions?.capabilities||[];
  const companyAdmin=['OWNER','ADMIN'].includes(meta?.role);
  const visibleTabs=TABS.filter(t=>t.id!=='users'&&(t.id!=='company'||companyAdmin));
  const {data:integrity,isFetching:integrityLoading}:any=useQuery({queryKey:['integrity',org],queryFn:()=>apiGet(orgApi(org,'integrity')),enabled:tab==='system'&&caps.includes('integrity')});
  const enabled=new Set(meta?.config?.modules||[]);
  const planId=meta?.billing?.enabled ? meta.billing.plan : null;
  const allowedSections=isPlanId(planId)?new Set(planModuleIds(planId,meta.billing.status)):null;
  const wagesOn=resourceFullyEnabled(meta?.config||{},'payRuns');
  const wagesNeedPlan=!!allowedSections&&!allowedSections.has('payroll');
  const wagesOnTrial=isPlanId(planId)&&!wagesNeedPlan&&!planModuleIds(planId).includes('payroll');
  const wagesPlan=PLANS.find(x=>planModuleIds(x.id).includes('payroll'))?.name;
  const exampleCurrency = CURRENCY_CODES.find(c => c !== currencyForm?.base) || 'USD';

  async function send(action:string,body:any={},method:'PATCH'|'POST'='PATCH'){
    setBusy(true);setMsg('');
    try{const r=await apiSend(orgApi(org,'settings'),method,{action,...body});await Promise.all([qc.invalidateQueries({queryKey:['meta',org]}),qc.invalidateQueries({queryKey:['meta-settings',org]}),qc.invalidateQueries({queryKey:['overview',org]})]);
      toast.push({tone:'success',title:'Settings updated',description:r.message || 'Your changes have been saved.'});return r;
    }catch(e:any){toast.push({tone:'error',title:'Could not save',description:userMessage(e, 'We couldn’t save those settings. Please try again.')});}finally{setBusy(false);setConfirm(null);} }
  async function saveGeneral(e:React.FormEvent){e.preventDefault();setSaving(true);
    try{await apiSend(orgApi(org,'settings'),'PATCH',{action:'updateOrg',...form});await Promise.all([qc.invalidateQueries({queryKey:['meta',org]}),qc.invalidateQueries({queryKey:['meta-settings',org]})]);toast.push({tone:'success',title:'Company details saved'});}
    catch(e:any){toast.push({tone:'error',title:'Save failed',description:userMessage(e, 'We couldn’t save your company details. Please try again.')});}finally{setSaving(false);} }
  function onLogo(file:File|undefined){
    if(!file) return;
    if(!['image/png','image/jpeg'].includes(file.type)){toast.push({tone:'error',title:'Use a PNG or JPG image',description:'Your company logo must be a PNG or JPG file.'});return;}
    if(file.size>300*1024){toast.push({tone:'error',title:'Logo is too large',description:'Please use a PNG or JPG under 300 KB.'});return;}
    const reader=new FileReader();
    reader.onload=()=>setCompanyForm((v:any)=>({...v,logoDataUrl:String(reader.result||'')}));
    reader.readAsDataURL(file);
  }
  function parseCsv(text:string){
    const lines=text.trim().split(/\r?\n/).filter(Boolean); if(lines.length<2)return[];
    const heads=lines[0].split(',').map(h=>h.trim().replace(/^"|"$/g,''));
    return lines.slice(1).map(l=>{const cells=l.match(/("([^"]|"")*"|[^,]*)(,|$)/g)?.map(c=>c.replace(/,$/,'').replace(/^"|"$/g,'').replace(/""/g,'"'))||l.split(',');
      return Object.fromEntries(heads.map((h,i)=>[h,cells[i]??'']));});
  }
  if(isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-1/3"/><Skeleton className="h-96"/></div>;
  if(!caps.includes('settings.view')) return <Card><EmptyState icon="ShieldCheck" title="Settings are restricted" description={`Your role (${ROLES.find(r=>r.id===meta?.role)?.label || statusLabel(meta?.role)}) can use the everyday sections but cannot change settings. Ask an owner or administrator if you need a different role.`}/></Card>;
  return <div className="space-y-4">
    <div><h1 className={usersPage?'page-title':'own-title heading'}>{usersPage?'Users & roles':'Settings'}</h1><p className="caption mt-1">{usersPage?'Manage your team, invitations and workspace access.':'Company details, enabled sections, and your data.'}</p></div>
    {!usersPage&&<div className="hidden lg:block"><Tabs tabs={visibleTabs} active={tab} onChange={setTab}/></div>}
    {!usersPage&&!mobileSection&&<nav aria-label="Settings sections" className="grid gap-3 lg:hidden">
      {visibleTabs.map(t=>{
        const info:Record<string,[string,string]>={general:['Building2','Company details, tax and pay'],branding:['FileText','Logo and wording on your documents'],currency:['Banknote','Currencies and exchange rates'],modules:['LayoutGrid','Choose the sections your team uses'],users:['Users','Invite people and manage access'],setup:['Briefcase','Business type and size'],data:['Database','Import, export and manage records'],notifications:['Bell','Choose which updates you receive'],system:['ShieldCheck','Plan details and recent activity'],company:['Building2','Export data and manage company access']};
        return <MobileActionTile key={t.id} onClick={()=>{setTab(t.id);setMobileSection(true);}} icon={info[t.id][0]} label={t.label} description={info[t.id][1]}/>;
      })}
    </nav>}
    {!usersPage&&mobileSection&&<div className="flex items-center gap-3 lg:hidden"><Button variant="outline" icon="ArrowLeft" onClick={()=>setMobileSection(false)}>All settings</Button><h2 className="font-semibold">{TABS.find(t=>t.id===tab)?.label}</h2></div>}
    <div className={`${usersPage||mobileSection?'':'hidden lg:block'} space-y-4`}>


    {tab==='general'&&<div className="space-y-4"><Card><CardHead title="Tax defaults" subtitle="When off, tax fields and document details are hidden. Saved values are preserved. When on, the default rate applies to new invoices and purchase orders."/>
      <form className="flex flex-col items-start gap-4 p-4" onSubmit={e=>{e.preventDefault(); const rate=Number(taxForm.rate); if(taxForm.enabled&&(!Number.isFinite(rate)||rate<=0||rate>100)){toast.push({tone:'error',title:'Enter a tax rate between 0 and 100%'});return;} send('updateTax',{enabled:taxForm.enabled,rate:taxForm.rate===''?0:rate});}}>
        <Toggle checked={taxForm.enabled} onChange={enabled=>setTaxForm(v=>({...v,enabled}))} label="Enable tax"/>
        {taxForm.enabled&&<Field label="Default tax rate (%)"><input className="input" type="number" min="0" max="100" step="any" value={taxForm.rate} onChange={e=>setTaxForm(v=>({...v,rate:e.target.value}))}/></Field>}
        <Button type="submit" variant="primary" loading={busy}>Save tax defaults</Button>
      </form></Card>
      <Card><CardHead title="How you pay people" subtitle="New staff start with this choice. You can change it for one person on their staff record."/>
      <form className="space-y-4 p-4" onSubmit={e=>{e.preventDefault();send('updatePay',{basis:payForm.basis,weekHours:Number(payForm.weekHours),overtimeRate:Number(payForm.overtimeRate)});}}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Pay people"><select className="select" value={payForm.basis} onChange={e=>setPayForm(v=>({...v,basis:e.target.value}))}>{PAY_BASES.map(b=><option key={b} value={b}>{statusLabel(b)}</option>)}</select></Field>
          <Field label="Normal hours in a week"><input className="input" type="number" min="1" max="84" step="any" required value={payForm.weekHours} onChange={e=>setPayForm(v=>({...v,weekHours:e.target.value}))}/></Field>
          <Field label="Overtime rate (times normal pay)"><input className="input" type="number" min="1" max="5" step="any" required value={payForm.overtimeRate} onChange={e=>setPayForm(v=>({...v,overtimeRate:e.target.value}))}/></Field>
        </div>
        <p className="caption">Myla uses these to work out what each time sheet costs a job{wagesOn?', and to prepare hourly wages.':'.'}</p>
        {wagesNeedPlan&&<p className="rounded-md border divider bg-slate-50 p-3 text-sm dark:bg-ink-950/50">Preparing wages and payslips is not part of the {meta.config.plan} plan. It comes with the {wagesPlan} plan. {['OWNER','ADMIN'].includes(meta.role)&&<Link href={`/${org}/billing`} className="font-semibold underline">See plans</Link>}</p>}
        {wagesOnTrial&&<div className="flex flex-wrap items-center justify-between gap-3 rounded-md border divider bg-slate-50 p-3 text-sm dark:bg-ink-950/50"><p className="min-w-0 flex-1">Wages and payslips are included in your free trial. After the trial they come with the {wagesPlan} plan, and your wage records are kept.</p>{!wagesOn&&<Button type="button" variant="outline" size="sm" loading={busy} onClick={()=>send('toggleModule',{moduleId:'payroll',enabled:true})}>Switch on Wages</Button>}</div>}
        <Button type="submit" variant="primary" loading={busy}>Save pay settings</Button>
      </form></Card><Card><CardHead title="Company details" subtitle="Used on invoices, reports and documents"/>
      <form onSubmit={saveGeneral} className="grid gap-4 p-4 sm:grid-cols-2">
        <Field label="Trading name" required><input className="input" value={form.name||''} onChange={e=>setForm({...form,name:e.target.value})}/></Field>
        <Field label="Legal name"><input className="input" value={form.legalName||''} onChange={e=>setForm({...form,legalName:e.target.value})}/></Field>
        <Field label="Registration number"><input className="input" value={form.regNumber||''} onChange={e=>setForm({...form,regNumber:e.target.value})}/></Field>
        <Field label="Country"><input className="input" value={form.country||''} onChange={e=>setForm({...form,country:e.target.value})}/></Field>
        <Field label="Base currency"><select className="select" value={form.baseCurrency||'USD'} onChange={e=>setForm({...form,baseCurrency:e.target.value})}>{CURRENCY_CODES.map(c=><option key={c} value={c}>{c} · {CURRENCY_LABELS[c]}</option>)}</select></Field>
        <Field label="Headcount"><input className="input" type="number" value={form.headcount||''} onChange={e=>setForm({...form,headcount:e.target.value})}/></Field>
        <div className="sm:col-span-2"><Button type="submit" variant="primary" loading={saving} icon="Save">Save changes</Button></div>
      </form></Card></div>}

    {tab==='branding'&&<div className="space-y-4">
      <Card><CardHead title="Your company on financial documents" subtitle="Quotations, invoices, bills, certificates, receipts and orders use these details and your own logo"/>
        <form onSubmit={e=>{e.preventDefault();send('updateCompany',{company:companyForm});}} className="space-y-4 p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Company logo" hint="PNG or JPG, under 300 KB. Leave blank to show your initials in a branded badge." wide>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex h-16 w-28 shrink-0 items-center justify-center overflow-hidden rounded border divider bg-slate-50 dark:bg-ink-950/40">
                  {companyForm.logoDataUrl?<img src={companyForm.logoDataUrl} alt="Company logo preview" className="max-h-full max-w-full object-contain"/>:<span className="text-lg font-bold text-brand-700 dark:text-brand-300">{(companyForm.displayName||meta?.org?.name||'CO').split(/\s+/).filter(Boolean).slice(0,2).map((w:string)=>w[0].toUpperCase()).join('')}</span>}
                </div>
                <label className="cursor-pointer"><input type="file" accept="image/png,image/jpeg" className="hidden" onChange={e=>onLogo(e.target.files?.[0])}/><span className="inline-flex h-9 items-center rounded-md border divider bg-white px-3 text-xs font-medium dark:bg-ink-900">Upload logo</span></label>
                {companyForm.logoDataUrl&&<Button type="button" variant="ghost" size="sm" icon="X" onClick={()=>setCompanyForm((v:any)=>({...v,logoDataUrl:''}))}>Remove</Button>}
              </div>
            </Field>
            <Field label="Document display name" hint="Falls back to your trading name when blank"><input className="input" value={companyForm.displayName||''} onChange={e=>setCompanyForm({...companyForm,displayName:e.target.value})} placeholder={meta?.org?.name}/></Field>
            <Field label="Legal name on documents"><input className="input" value={companyForm.legalName||''} onChange={e=>setCompanyForm({...companyForm,legalName:e.target.value})} placeholder={meta?.org?.legalName||''}/></Field>
            <Field label="Registration number"><input className="input" value={companyForm.registrationNo||''} onChange={e=>setCompanyForm({...companyForm,registrationNo:e.target.value})} placeholder={meta?.org?.regNumber||''}/></Field>
            {meta?.config?.tax?.enabled===true&&<Field label="VAT / tax number"><input className="input" value={companyForm.taxNo||''} onChange={e=>setCompanyForm({...companyForm,taxNo:e.target.value})}/></Field>}
            <Field label="Website"><input className="input" value={companyForm.website||''} onChange={e=>setCompanyForm({...companyForm,website:e.target.value})}/></Field>
            <Field label="Postal / physical address" wide><textarea className="input min-h-[76px] resize-y py-2" value={companyForm.address||''} onChange={e=>setCompanyForm({...companyForm,address:e.target.value})} placeholder="Street, city, country"/></Field>
            <Field label="Email"><input className="input" type="email" value={companyForm.email||''} onChange={e=>setCompanyForm({...companyForm,email:e.target.value})}/></Field>
            <Field label="Phone"><input className="input" value={companyForm.phone||''} onChange={e=>setCompanyForm({...companyForm,phone:e.target.value})}/></Field>
            <Field label="Banking details" wide hint="Account name, bank, branch, account number and any reference instruction"><textarea className="input min-h-[76px] resize-y py-2" value={companyForm.bankDetails||''} onChange={e=>setCompanyForm({...companyForm,bankDetails:e.target.value})}/></Field>
            <Field label="Quotation introduction" wide><textarea className="input min-h-[76px] resize-y py-2" value={companyForm.quoteIntro||''} onChange={e=>setCompanyForm({...companyForm,quoteIntro:e.target.value})}/></Field>
            <Field label="Payment terms" wide hint="Shown beside deposit and payment instructions"><textarea className="input min-h-[76px] resize-y py-2" value={companyForm.paymentTerms||''} onChange={e=>setCompanyForm({...companyForm,paymentTerms:e.target.value})} placeholder="e.g. 70% deposit before commencement, balance on practical completion"/></Field>
            <Field label="Default deposit (%)" hint="Quotations show the deposit and balance automatically"><input className="input" type="number" min="0" max="100" step="any" value={companyForm.depositPct??0} onChange={e=>setCompanyForm({...companyForm,depositPct:Number(e.target.value)||0})}/></Field>
            <Field label="Materials / client responsibilities" wide><textarea className="input min-h-[76px] resize-y py-2" value={companyForm.clientMaterials||''} onChange={e=>setCompanyForm({...companyForm,clientMaterials:e.target.value})}/></Field>
            <Field label="Warranty & delivery" wide><textarea className="input min-h-[76px] resize-y py-2" value={companyForm.warrantyDelivery||''} onChange={e=>setCompanyForm({...companyForm,warrantyDelivery:e.target.value})}/></Field>
            <Field label="Prepared / signed by"><input className="input" value={companyForm.preparedBy||''} onChange={e=>setCompanyForm({...companyForm,preparedBy:e.target.value})}/></Field>
            <Field label="Footer note"><input className="input" value={companyForm.footerNote||''} onChange={e=>setCompanyForm({...companyForm,footerNote:e.target.value})}/></Field>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t divider pt-4"><p className="caption">MYLA appears only as a small “Generated by MYLA” footer. All other branding comes from this workspace.</p><Button type="submit" variant="primary" icon="Save" loading={busy}>Save document branding</Button></div>
        </form></Card>
    </div>}

    {tab==='currency'&&currencyForm&&<div className="space-y-4">
      <Card><CardHead title="Currencies & exchange rates" subtitle="Records keep the currency they were entered in; reports show totals in your base currency"/>
        <p className="caption px-4 pt-3">Need a quick personal view instead? Use the currency button in the top bar. It changes only this browser's display and does not alter the workspace base currency or shared rates.</p>
        <div className="space-y-5 p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Base / reporting currency" hint="All dashboard, report and wallet totals convert into this currency."><select className="select" disabled={!caps.includes('settings.manage')} value={currencyForm.base} onChange={e=>{
              setCurrencyForm(switchCurrencyBase(currencyForm, e.target.value));
            }}>{CURRENCY_CODES.map(c=><option key={c} value={c}>{c} · {CURRENCY_LABELS[c]}</option>)}</select></Field>
            <div className="rounded-md border divider bg-slate-50 p-3 dark:bg-ink-950/40"><p className="text-xs font-semibold uppercase tracking-wide muted">Try a conversion</p>
              <div className="mt-2 flex items-center gap-2"><input className="input w-32" type="number" value={fxExample} onChange={e=>setFxExample(e.target.value)}/><span className="text-xs muted">{exampleCurrency} =</span><span className="text-sm font-semibold">{money(toBase(Number(fxExample)||0,exampleCurrency,currencyForm),currencyForm.base)}</span></div>
              <p className="mt-1.5 text-xs muted">Manual reporting rates — not live market rates.</p></div>
          </div>
          <div><p className="label">Currencies you use</p><div className="mt-1.5 flex flex-wrap gap-2">{CURRENCY_CODES.map(c=><label key={c} className={`flex items-center gap-2 rounded-md border px-3 py-2 text-xs ${currencyForm.enabled.includes(c)?'border-brand-400 bg-brand-50 dark:bg-brand-500/10':'divider'}`}>
            <input type="checkbox" className="h-3.5 w-3.5 accent-brand-500" disabled={!caps.includes('settings.manage')||c===currencyForm.base} checked={currencyForm.enabled.includes(c)}
              onChange={e=>setCurrencyForm({...currencyForm,enabled:e.target.checked?[...currencyForm.enabled,c]:currencyForm.enabled.filter((x:string)=>x!==c)})}/>
            <span className="font-semibold">{c}</span><span className="muted">{CURRENCY_LABELS[c]}</span>{c===currencyForm.base&&<span className="text-xs text-brand-700 dark:text-brand-300">base</span>}</label>)}</div></div>
          <div><p className="label">Exchange rates</p><p className="mt-0.5 text-xs muted">How many units of each currency make one {currencyForm.base}? Update these whenever your bookkeeper changes the rate.</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{CURRENCY_CODES.filter(c=>c!==currencyForm.base).map(c=><Field key={c} label={`1 ${currencyForm.base} = ? ${c}`}><input className="input" type="number" min="0.000001" step="0.01" disabled={!caps.includes('settings.manage')||!currencyForm.enabled.includes(c)} value={currencyForm.rates[c]??''} onChange={e=>setCurrencyForm({...currencyForm,rates:{...currencyForm.rates,[c]:Number(e.target.value)}})}/></Field>)}</div></div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t divider pt-4">
            <p className="text-xs muted">{currencyForm.updatedAt?`Last saved by ${currencyForm.updatedBy||'an administrator'} on ${date(currencyForm.updatedAt)}.`:'Using the default starter rates. Save your own rates before reporting in more than one currency.'}</p>
            {caps.includes('settings.manage')&&<Button variant="primary" icon="Save" loading={busy} onClick={()=>send('updateCurrency',{currency:currencyForm,baseCurrency:currencyForm.base})}>Save currencies</Button>}
          </div>
        </div></Card>
      <Card><CardHead title="How conversion works" subtitle="Clear, reversible and auditable"/><div className="grid gap-3 p-4 sm:grid-cols-3">
        {[['1','Keep the original','Invoices, orders, budgets, wallets and PDFs keep the currency they were entered in.'],['2','Convert for reporting','Dashboards, reports, wallet summaries and job 360 totals are added up in '+currencyForm.base+'.'],['3','Audit the rate','Every rate change is written to the workspace activity log with the person who saved it.']].map(([n,t,d])=><div key={n} className="rounded-md border divider p-3"><span className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-100 text-xs font-semibold dark:bg-ink-800">{n}</span><p className="mt-2 text-xs font-semibold">{t}</p><p className="mt-1 text-xs leading-relaxed muted">{d}</p></div>)}
      </div></Card>
    </div>}

    {tab==='modules'&&<div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4"><div><p className="text-sm font-semibold">Sections on your sidebar</p><p className="mt-0.5 text-xs muted">{[...enabled].filter(id=>isOfferedModule(String(id))).length} of {meta.modules.filter((m:any)=>isOfferedModule(m.id)).length} sections on · changes show on the sidebar straight away.</p>{wagesOnTrial&&<p className="mt-1 text-sm">Your free trial includes Wages, Ordering and Suppliers. After the trial they come with the {wagesPlan} plan, and your records are kept.</p>}</div><Badge tone="green">{meta.config.plan} plan</Badge></Card>
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4"><div><p className="text-sm font-semibold">Start small or open everything</p><p className="mt-0.5 max-w-2xl text-xs muted">Small builder: just clients, quotes, jobs, bills and payments — one job from first call to money in the bank. Essentials: the full day-to-day set. Or enable everything in your plan. You can switch sections on or off any time; your records are kept either way.</p></div>
        <div className="flex shrink-0 flex-wrap gap-2"><Button variant="outline" size="sm" icon="Minimize2" loading={busy} onClick={()=>send('applyPack',{pack:'solo'})}>{`Small builder (${SOLO_MODULE_IDS.length})`}</Button><Button variant="outline" size="sm" icon="Zap" loading={busy} onClick={()=>send('applyPack',{pack:'essentials'})}>{`Essentials (${STARTER_MODULE_IDS.length})`}</Button><Button variant="primary" size="sm" icon="Layers" loading={busy} onClick={()=>send('applyPack',{pack:'full'})}>Enable included sections</Button></div></Card>
      {Object.entries(grouped).map(([group,mods]:any)=><Card key={group}><CardHead title={group} subtitle={`${mods.filter((m:any)=>enabled.has(m.id)).length} of ${mods.length} switched on`}/>
        <div className="grid gap-px bg-slate-100 dark:bg-ink-800 sm:grid-cols-2">{mods.map((m:any)=><div key={m.id} className="flex items-start gap-3 bg-white p-4 dark:bg-ink-900 sm:[&:last-child:nth-child(odd)]:col-span-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border divider text-ink-500 dark:bg-ink-800 dark:text-slate-300"><Icon name={m.icon} size={16}/></span>
          <div className="min-w-0 flex-1"><p className="text-xs font-semibold text-ink-900 dark:text-white">{m.label}</p><p className="mt-0.5 text-xs leading-relaxed muted">{m.description}</p><div className="mt-1.5 flex gap-1"><Badge tone={m.tier==='CORE'?'slate':m.tier==='ENTERPRISE'?'violet':'blue'}>{({CORE:'Everyday',STANDARD:'Standard',ADVANCED:'Specialist',ENTERPRISE:'Specialist'} as Record<string,string>)[m.tier]}</Badge>{m.resources?.length>0&&<Badge tone="slate">{m.resources.length} {m.resources.length===1?'list':'lists'}</Badge>}</div></div>
          {allowedSections&&!allowedSections.has(m.id)?<span className="text-xs muted">Not included · <a className="text-brand-700 underline" href={`/${org}/billing`}>See plans</a></span>:<Toggle checked={enabled.has(m.id)} onChange={v=>send('toggleModule',{moduleId:m.id,enabled:v})}/>}</div>)}</div></Card>)}
    </div>}

    {tab==='users'&&<div className="space-y-4">{caps.includes('users.manage')&&<Card><CardHead title="Invite a teammate" subtitle="Send a seven-day invitation. Workspace access starts only after acceptance."/>
      <div className="grid gap-4 p-4 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
        <Field label="Full name"><input className="input" value={invite.name} onChange={e=>setInvite({...invite,name:e.target.value})} placeholder="Jane Moyo"/></Field>
        <Field label="Work email"><input className="input" type="email" value={invite.email} onChange={e=>setInvite({...invite,email:e.target.value})} placeholder="jane@company.co.zw"/></Field>
        <Field label="Role"><select className="select" value={invite.role} onChange={e=>setInvite({...invite,role:e.target.value})}>{ROLES.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}</select></Field>
        <Button variant="primary" loading={busy} icon="UserPlus" onClick={()=>send('invite',invite,'POST').then(r=>{if(r?.ok)setInvite({name:'',email:'',role:'VIEWER',entityId:'',staffEmployeeId:'',projectId:'',temporaryPassword:''});})}>Send invitation</Button>
      </div>
      <div className="border-t divider px-4 py-3"><Field label="Temporary password (optional)" hint="For a new user without email access only. At least 12 characters; share privately. They must sign in and accept within seven days. Existing accounts cannot be assigned a password here."><input className="input" type="password" autoComplete="new-password" minLength={12} value={invite.temporaryPassword} onChange={e=>setInvite({...invite,temporaryPassword:e.target.value})}/></Field></div>
      {invite.role.endsWith('_EXTERNAL')&&<div className="border-t divider px-4 py-3"><Field label="Link to client (portal scope)" hint="Portal users only see this client's records, projects and wallet."><select className="select" value={invite.entityId} onChange={e=>setInvite({...invite,entityId:e.target.value})}><option value="">Select a client…</option>{(meta.clients||[]).map((c:any)=><option key={c.id} value={c.id}>{c.label}</option>)}</select></Field></div>}
      {!invite.role.endsWith('_EXTERNAL')&&!isFullAccess(invite.role)&&<div className="grid gap-4 border-t divider px-4 py-3 sm:grid-cols-2"><Field label="Job they will work on" hint={openJobs.length?'They only see the jobs you give them. You can add more under Team members.':'Add a job first, or give them one later under Team members.'}><select className="select" value={invite.projectId} onChange={e=>setInvite({...invite,projectId:e.target.value})}><option value="">No job yet…</option>{openJobs.map((j:any)=><option key={j.id} value={j.id}>{j.label}</option>)}</select></Field>{(meta.employees||[]).length>0&&<Field label="Existing staff record (optional)" hint="Choose this person if they are already in your staff list."><select className="select" value={invite.staffEmployeeId} onChange={e=>setInvite({...invite,staffEmployeeId:e.target.value})}><option value="">Not in the staff list yet</option>{(meta.employees||[]).map((e:any)=><option key={e.id} value={e.id}>{e.label}</option>)}</select></Field>}</div>}
      <div className="border-t divider px-4 py-3 text-xs leading-relaxed muted">{meta.invitationEmailConfigured ? "New teammates choose a password; existing users sign in to accept. Invitations expire after seven days, and access starts only after acceptance." : "Email delivery is not configured. Invitations will be queued and may be sent later once email is configured. No access is granted until acceptance."}</div>
      </Card>}
      {caps.includes('users.manage')&&<Card><CardHead title="Pending invitations" subtitle="Links expire after seven days. Resending invalidates the previous link."/><div className="divide-y divider">{(meta.pendingInvites||[]).length===0?<p className="p-4 text-xs muted">No pending invitations.</p>:(meta.pendingInvites||[]).map((i:any)=><div key={i.id} className="flex flex-wrap items-center gap-3 p-4"><div className="min-w-0 flex-1"><p className="text-sm font-medium">{i.name} · {roleLabel(i.role)}</p><p className="text-xs muted">{i.email} · {i.offline_user_id?'Temporary password · ':''}{new Date(i.expires_at).getTime()<=Date.now()?'Expired':`Expires ${date(i.expires_at)}`}</p></div><Button variant="outline" size="sm" loading={busy} onClick={()=>send('resendInvite',{inviteId:i.id},'POST')}>{i.offline_user_id?'Renew invitation':'Resend invitation'}</Button><Button variant="ghost" size="sm" loading={busy} onClick={()=>send('cancelInvite',{inviteId:i.id},'POST')}>Cancel</Button></div>)}</div></Card>}
      <Card className="overflow-hidden"><CardHead title="Team members" subtitle={caps.includes('users.manage')?`${meta.users.length} ${meta.users.length===1?'person':'people'} in this workspace`:'Your own account in this workspace'}/>
        <div className="divide-y divider">{meta.users.map((u:any)=>{
          const clientName=(meta.clients||[]).find((c:any)=>c.id===u.entityId)?.label;
          const jobs=jobsOf(u.staffEmployeeId);
          const scopeText=!caps.includes('users.manage')
            ?'Role set by an owner or administrator'
            :u.role.endsWith('_EXTERNAL')
              ?(clientName?`Client: ${clientName}`:'No client linked yet')
              :isFullAccess(u.role)?'Whole company access'
              :(jobs.length?`${jobs.length} job${jobs.length===1?'':'s'}`:'Sees no jobs yet');
          return <div key={u.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-md text-xs font-semibold text-white" style={{background:u.avatarColor}}>{u.name.split(' ').map((w:string)=>w[0]).slice(0,2).join('')}</span>
          <div className="min-w-0 flex-1 basis-[260px]">
            <p className="text-sm font-medium">{u.name}</p>
            <p className="truncate text-xs muted">{u.email}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <Badge tone={isFullAccess(u.role)?'green':u.role.endsWith('_EXTERNAL')?'violet':'blue'}>{roleLabel(u.role)}</Badge>
              <span className="text-xs font-semibold uppercase tracking-wide muted">Current role</span>
              <span className="text-xs muted">· {scopeText}</span>
            </div>
            {caps.includes('users.manage')&&!u.role.endsWith('_EXTERNAL')&&!isFullAccess(u.role)&&jobs.length>0&&<ul className="mt-1.5 flex flex-wrap gap-1.5" aria-label={`Jobs ${u.name} can see`}>{jobs.map((j:any)=><li key={j.id} className="inline-flex max-w-full items-center gap-1 rounded-md border divider px-2 py-1 text-xs"><span className="truncate">{j.label}</span><button type="button" disabled={busy} aria-label={`Remove ${u.name} from ${j.label}`} onClick={()=>send('takeJob',{userId:u.id,projectId:j.id})} className="muted hover:text-red-600"><Icon name="X" size={12}/></button></li>)}</ul>}
          </div>
          {caps.includes('users.manage')&&<div className="flex flex-wrap items-center gap-2">
            <div><label className="label" htmlFor={`role-${u.id}`}>Change role</label>
              <select id={`role-${u.id}`} className="select w-auto min-w-[190px]" value={u.role} disabled={!caps.includes('users.manage')||u.id===meta.user.id}
                onChange={e=>send('setRole',{userId:u.id,role:e.target.value})}>{ROLES.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}</select></div>
            {u.role.endsWith('_EXTERNAL')&&<div><label className="label" htmlFor={`scope-${u.id}`}>Assigned client</label>
              <select id={`scope-${u.id}`} className="select w-auto min-w-[160px]" value={u.entityId||''} disabled={!caps.includes('users.manage')}
                onChange={e=>send('setScope',{userId:u.id,entityId:e.target.value||null})}><option value="" disabled>Choose a client…</option>{(meta.clients||[]).map((c:any)=><option key={c.id} value={c.id}>{c.label}</option>)}</select></div>}
            {!u.role.endsWith('_EXTERNAL')&&!isFullAccess(u.role)&&<>
              <div><label className="label" htmlFor={`job-${u.id}`}>Give a job</label>
                <select id={`job-${u.id}`} className="select w-auto min-w-[180px]" value="" disabled={busy}
                  onChange={e=>e.target.value&&send('giveJob',{userId:u.id,projectId:e.target.value})}><option value="">{openJobs.length?'Choose a job…':'No open jobs yet'}</option>{openJobs.filter((j:any)=>!jobs.some((x:any)=>x.id===j.id)).map((j:any)=><option key={j.id} value={j.id}>{j.label}</option>)}</select></div>
              {(meta.employees||[]).length>0&&<div><label className="label" htmlFor={`staff-${u.id}`}>Staff record</label>
                <select id={`staff-${u.id}`} className="select w-auto min-w-[160px]" value={u.staffEmployeeId||''}
                  onChange={e=>send('setStaffEmployee',{userId:u.id,employeeId:e.target.value||null})}><option value="">Not linked</option>{(meta.employees||[]).map((e:any)=><option key={e.id} value={e.id}>{e.label}</option>)}</select></div>}
            </>}
          </div>}
          {caps.includes('users.manage')&&u.role!=='OWNER'&&u.id!==meta.user.id&&<Button variant="ghost" size="sm" className="text-red-600" icon="Trash2" onClick={()=>setConfirm({title:`Remove ${u.name}?`,desc:'Their workspace access and sessions will be revoked.',action:'removeUser',body:{userId:u.id},method:'PATCH'})}>Remove</Button>}
          <span className="hidden text-xs muted sm:block">Joined {date(u.joined)}</span></div>;})}</div></Card>
      <Card className="overflow-hidden"><CardHead title="Role permissions" subtitle={`Reference guide to all ${ROLES.length} available roles — not the permissions of the people listed above. Every save is checked against this matrix immediately.`}/>
        <div className="overflow-x-auto"><table className="w-full text-left text-[13px]"><thead className="border-y divider bg-slate-50 muted dark:bg-ink-950/50"><tr><th className="table-th">Role</th><th className="table-th text-right">Read</th><th className="table-th text-right">Write</th><th className="table-th">Delete</th><th className="table-th">Wallets</th><th className="table-th">Scope</th></tr></thead>
          <tbody className="divide-y divider">{ROLES.map(r=>{const rule=ROLE_RULES[r.id]; const reads=(meta.config.resources||[]).filter((x:string)=>canRead(r.id,x)).length; const writes=(meta.config.resources||[]).filter((x:string)=>canWrite(r.id,x)).length;
            const w=(rule.capabilities as string[]).filter((c:string)=>c.startsWith('wallet.')).map((c:string)=>c.split('.')[1]).join(', ')||'none';
            return <tr key={r.id} className={r.id===meta.role?'bg-slate-50 dark:bg-ink-950/50':''}><td className="table-td"><p className="font-medium">{r.label}</p><p className="text-xs muted">{r.desc}</p></td>
              <td className="table-td text-right"><Badge tone={reads?'slate':'red'}>{reads} / {meta.config.resources.length}</Badge></td>
              <td className="table-td text-right"><Badge tone={writes?'blue':'slate'}>{writes}</Badge></td>
              <td className="table-td">{canDelete(r.id)?<Badge tone="amber">Yes</Badge>:<Badge tone="slate">No</Badge>}</td>
              <td className="table-td"><span className="text-xs muted">{w}</span></td>
              <td className="table-td">{rule.scoped?<Badge tone="violet">Own client / jobs</Badge>:isFullAccess(r.id)?<Badge tone="green">Whole company</Badge>:<Badge tone="blue">Department + own jobs</Badge>}</td></tr>;})}</tbody></table></div></Card>
      <Card><CardHead title="Your access" subtitle={`Signed in as ${roleLabel(meta.role)}`}/><div className="flex flex-wrap gap-1.5 p-5">{caps.map(c=><Badge key={c} tone="blue">{CAP_LABELS[c]||c}</Badge>)}</div></Card></div>}

    {tab==='setup'&&<div className="space-y-4"><Card><CardHead title="Recalculate your sections" subtitle="Changing your type or size works out which sections appear again"/>
      <div className="space-y-5 p-5"><div><p className="label">Company type</p><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{COMPANY_TYPES.map(t=><button key={t.id} onClick={()=>setType(t.id)} className={`flex items-center gap-2 rounded-lg border p-2.5 text-left text-xs transition ${type===t.id?'border-brand-400 bg-brand-50 dark:bg-brand-500/10':'divider'}`}><Icon name={t.icon} size={15}/>{t.label}</button>)}</div></div>
      <div><p className="label">Company size</p><div className="flex flex-wrap gap-2">{COMPANY_SIZES.map(s=><button key={s.id} onClick={()=>setSize(s.id)} className={`rounded-lg border px-3 py-2 text-xs transition ${size===s.id?'border-brand-400 bg-brand-50 dark:bg-brand-500/10':'divider'}`}><span className="font-semibold">{s.label}</span><span className="ml-1.5 muted">{s.range}</span></button>)}</div></div>
      <div><p className="label">How you work</p><div className="flex flex-wrap gap-2">{OFFERED_QUALIFIERS.map(q=><button key={q.id} onClick={()=>setQuals(v=>v.includes(q.id)?v.filter(x=>x!==q.id):[...v,q.id])} className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition ${quals.includes(q.id)?'border-brand-400 bg-brand-50 text-brand-800 dark:bg-brand-500/10 dark:text-brand-300':'divider muted'}`}>{quals.includes(q.id)?<Lucide.Check size={12}/>:<Lucide.Plus size={12}/>}{q.label}</button>)}</div></div>
      <Button variant="primary" loading={busy} icon="RefreshCw" onClick={()=>send('reconfigure',{companyType:type,size,qualifiers:quals},'POST')}>Update my sections</Button></div></Card></div>}

    {tab==='data'&&<div className="space-y-4">
      {demo&&<Card><CardHead title="Demo data" subtitle="616 demo records — jobs, staff, orders, invoices, time sheets, site queries, safety and more"/>
        <div className="flex flex-wrap items-center justify-between gap-3 p-5"><p className="max-w-lg text-xs muted">Fills an empty company with sample records to look around. It will not load over records you have added yourself.</p>
          <Button variant="primary" icon="Database" loading={busy} onClick={()=>setConfirm({title:'Load sample records?',desc:'616 sample records will be added. Any sample records already here start again from the beginning. If you have added your own records, nothing changes.',action:'seedDemo'})}>Load demo data</Button></div></Card>}
      <Card><CardHead title="Import CSV" subtitle="Paste a CSV with a header row (for example name,status,amount)"/>
        <div className="grid gap-4 p-5 sm:grid-cols-[220px_1fr]"><Field label="Target resource"><select className="select" value={csvResource} onChange={e=>setCsvResource(e.target.value)}>{csvDefs.map((r:any)=><option key={r.id} value={r.id}>{r.label}</option>)}</select></Field>
          <Field label="CSV data"><textarea className="input min-h-[100px] font-mono text-xs" value={csv} onChange={e=>setCsv(e.target.value)} placeholder={'name,type,city,status\nNew Client,Private developer,Harare,ACTIVE'}/></Field>
          <div className="sm:col-span-2"><Button variant="primary" icon="Upload" loading={busy} onClick={()=>{const rows=parseCsv(csv);if(!rows.length){toast.push({tone:'error',title:'No rows found',description:'Include a header row and at least one data row.'});return;}send('importCsv',{resource:csvResource,rows},'POST');}}>Import rows</Button></div></div></Card>
      {caps.includes('records.delete')&&<DeletedRecords org={org}/>}
      <Card><CardHead title="Export & clear" subtitle="Download any dataset or wipe business records"/>
        <div className="flex flex-wrap items-center gap-3 p-5"><select className="select w-auto min-w-[200px]" value={csvResource} onChange={e=>setCsvResource(e.target.value)}>{csvDefs.map((r:any)=><option key={r.id} value={r.id}>{r.label}</option>)}</select>
          <a href={orgApi(org,`records/${csvResource}?mode=csv`)} download><Button icon="Download">Export CSV</Button></a>
          <Button variant="ghost" className="text-red-600" icon="Trash2" onClick={()=>setConfirm({title:'Clear all business records?',desc:'Every record in this workspace will be deleted. Users, settings and modules are kept.',action:'clearData'})}>Clear all records</Button></div></Card></div>}

    {tab==='notifications'&&<NotificationSettings org={org}/>}
    {tab==='company'&&companyAdmin&&<CompanyControls org={org} embedded/>}
    {tab==='system'&&<div className="space-y-4">
      {caps.includes('integrity')&&<Card><CardHead title="Link integrity" subtitle="Every cross-module reference, wallet balance and derived project figure" action={<Button size="sm" icon="RefreshCw" loading={integrityLoading} onClick={()=>qc.invalidateQueries({queryKey:['integrity',org]})}>Re-run</Button>}/>
        <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4">
          {[['Cross-module refs',num(integrity?.checkedRefs),integrity?.brokenRefCount===0?'All resolve':'Broken links'],['Wallet ledger',num(integrity?.ledgerEntries),integrity?.walletMismatches?.length===0?'Reconciled':'Mismatch'],['Project funding',num(integrity?.fundingMismatches?.length),integrity?.fundingMismatches?.length===0?'Reconciled':'Mismatch'],['Orphan wallet rows',num(integrity?.walletOrphanCount),integrity?.walletOrphanCount===0?'None':'Found']].map(([l,v,sub])=><div key={String(l)} className="rounded-lg border divider bg-slate-50/60 p-3 dark:bg-ink-950/40"><p className="text-xs muted">{l}</p><p className="mt-1 text-lg font-semibold tabular-nums">{v}</p><p className="text-xs muted">{sub}</p></div>)}
        </div>
        {integrity&&<div className="border-t divider px-5 py-3"><Badge tone={integrity.ok?'green':'red'}>{integrity.ok?'All links healthy':'Integrity issues found'}</Badge><span className="ml-2 text-xs muted">{integrity.checkedRecords} records · {integrity.wallets} wallets · checked {date(integrity.generatedAt)}</span></div>}</Card>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {[['Plan',meta.config.plan],['Sections on',num(meta.config.modules.filter(isOfferedModule).length)],['Record lists',num(meta.config.resources.length)],['User limit',num(meta.config.limits.users)],['Job limit',num(meta.config.limits.projects)],['Storage',`${num(meta.config.limits.storageMb/1000)} GB`],['Country settings',meta.config.localePack],['Main currency',meta.org.baseCurrency]].map(([l,v])=><Card key={String(l)} className="p-4"><p className="text-xs font-semibold uppercase tracking-wider muted">{l}</p><p className="mt-1.5 text-lg font-semibold">{v}</p></Card>)}</div>
      <Card><CardHead title="Extra options" subtitle="Based on your company size and your answers"/>
        <div className="flex flex-wrap gap-2 p-5">{Object.entries(meta.config.flags).map(([k,v])=><Badge key={k} tone={v?'green':'slate'}>{k.replace(/([A-Z])/g,' $1').trim()}</Badge>)}</div></Card>
      <Card className="overflow-hidden"><CardHead title="Audit log" subtitle="Most recent workspace actions"/>
        <div className="divide-y divider">{meta.audit.slice(0,12).map((a:any)=><div key={a.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5"><span className="text-xs font-medium">{a.actor}</span><span className="min-w-0 flex-1 truncate text-xs muted">{a.detail}</span><Badge tone={a.action==='DELETE'?'red':'slate'}>{a.action}</Badge><span className="text-xs muted">{date(a.createdAt)}</span></div>)}</div></Card></div>}
    </div>
    <ConfirmDialog open={!!confirm} onClose={()=>setConfirm(null)} loading={busy} title={confirm?.title||''} description={confirm?.desc}
      onConfirm={()=>{if(!confirm)return;send(confirm.action,confirm.body||{},confirm.method||'POST');}}/>
  </div>;
}
