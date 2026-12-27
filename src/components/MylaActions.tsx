'use client';
/* A change someone asked Myla for, from the request to an approved record.
 * Only the exact change on screen can be approved, and only by the person who
 * asked. Every permission is checked again on the server at each step. */
import {useCallback,useEffect,useRef,useState} from 'react';
import Link from '@/components/AppLink';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {apiGet,orgApi, PAGE_META } from '@/lib/client';
import {date,money} from '@/lib/format';
import {statusLabel} from '@/lib/labels';
import type {MylaIntent,MylaRecord} from '@/lib/ask-myla';
import {RESOURCES,type Field} from '@/lib/resources';
import {visibleFields} from '@/lib/module-visibility';
import RecordForm,{initialValues} from './RecordForm';
import SearchSelect from './SearchSelect';
import MylaProblem,{askServer,problemFrom,type Problem} from './MylaProblem';
import {Button,Card,Icon} from './ui';

type Candidate={id:string;title:string;number:string;status:string};
type Draft={values:Record<string,unknown>;questions:string[];candidates:Candidate[];complete:boolean;targetQuery?:string};
type Change={label:string;before:unknown;after:unknown};
type Proposal={id:string;changes:Change[]};
type Step='reading'|'choose'|'details'|'review'|'unsure'|'done'|'cancelled';
const NO_DRAFT:Draft={values:{},questions:[],candidates:[],complete:true};
const BTN='h-[46px] !rounded-lg px-4 !text-[15px] font-semibold';
const PAD='px-3.5 sm:px-5';
const empty=(v:unknown)=>v==null||v===''||(Array.isArray(v)&&!v.length);
/** "Phone / mobile" reads as "phone" inside a sentence. */
const inWords=(label:string)=>label.split(/ \/ | — | \(/)[0].replace(/^[A-Z](?=[a-z])/,c=>c.toLowerCase());
function display(v:unknown,f:Field|undefined,currency:string):string{
  if(empty(v))return 'Not set';
  if(Array.isArray(v))return v.map((x:any)=>typeof x==='object'&&x?[x.description,x.qty!=null&&`${x.qty} ${x.unit||''}`.trim(),x.unitPrice!=null&&(currency?money(x.unitPrice,currency):String(x.unitPrice))].filter(Boolean).join(' · '):String(x)).join('\n');
  if(typeof v==='boolean')return v?'Yes':'No';
  if(f?.type==='currency')return currency?money(v,currency):String(v);
  if(f?.type==='percent')return `${v}%`;
  if(f?.type==='date')return date(v);
  if(f?.type==='select')return statusLabel(v);
  // A linked record arrives as "CLI-0004 Grace Chuma (id)".
  if(f?.type==='ref')return String(v).replace(/ \([0-9a-f-]{36}\)$/i,'');
  return typeof v==='object'?JSON.stringify(v):String(v);
}

export default function MylaActions({org,intent,turnId,recent}:{org:string;intent:MylaIntent;turnId?:string;recent?:MylaRecord[]}){
  const {data:meta}:any=useQuery({queryKey:['meta',org],queryFn:()=>apiGet(orgApi(org,PAGE_META))});const qc=useQueryClient();
  const {operation,resource}=intent,def=RESOURCES.find(d=>d.id===resource)!,one=def.singular.toLowerCase();
  const [step,setStep]=useState<Step>('reading'),[busy,setBusy]=useState(false),[problem,setProblem]=useState<Problem|null>(null);
  const [draft,setDraft]=useState<Draft>(NO_DRAFT),[row,setRow]=useState<any>(null),[form,setForm]=useState(false),[errors,setErrors]=useState<Record<string,string>>();
  const [prefill,setPrefill]=useState<Record<string,unknown>>({}),[proposal,setProposal]=useState<Proposal|null>(null),[saved,setSaved]=useState(''),[note,setNote]=useState('');
  const lock=useRef(false),started=useRef(false),heading=useRef<HTMLHeadingElement>(null);
  const config=meta?.config;
  const name=String(row?.[def.titleKey]||row?.title||row?.number||one),currency=String(row?.currency||prefill.currency||'');
  useEffect(()=>{if(step!=='reading'&&!form)heading.current?.focus();},[step,form]);

  const work=useCallback(async(run:()=>Promise<void>)=>{
    if(lock.current)return;lock.current=true;setBusy(true);setProblem(null);
    try{await run();}catch(e){setProblem(problemFrom(e,'The request timed out. No records were changed.'));}
    finally{lock.current=false;setBusy(false);}
  },[]);

  /** Asks the server for the exact before and after. Missing details open the form. */
  async function prepare(values:Record<string,unknown>,target:any,asked:Record<string,unknown>){
    const baseline:Record<string,unknown>=operation==='update'?initialValues(def,target,undefined,config.tax):{};
    // Untouched form defaults are not part of the change someone asked for.
    const sent=operation==='update'?Object.fromEntries(Object.entries(values).filter(([k,v])=>Object.hasOwn(asked,k)||JSON.stringify(v??'')!==JSON.stringify(baseline[k]??''))):values;
    setPrefill(values);setErrors(undefined);
    try{
      const {proposal:next}=await askServer(orgApi(org,'ai/actions'),{operation,resource,targetId:target?.id,expectedUpdatedAt:target?.updatedAt,values:sent,turnId},75000);
      setProposal(next);setForm(false);setNote('');setStep('review');
    }catch(e){
      const fields=(e as {errors?:Record<string,string>}).errors;
      if(!fields)throw e;
      setErrors(fields);setStep('details');setForm(true);
    }
  }
  async function pick(id:string,found:Draft=draft){
    const target=(await apiGet(orgApi(org,`records/${resource}/${encodeURIComponent(id)}`))).row;setRow(target);
    if(operation==='delete')return prepare({},target,{});
    setPrefill(found.values);
    if(Object.keys(found.values).length)return prepare(found.values,target,found.values);
    setStep('details');setForm(true);
  }
  useEffect(()=>{
    if(started.current||!config)return;started.current=true;
    void work(async()=>{
      // A bare "add a client" holds nothing to read, so it skips the AI service.
      // Already settled in the conversation: go straight to the review.
      if(intent.values){
        const known:Draft={...NO_DRAFT,values:intent.values};setDraft(known);
        if(intent.targetId)return pick(intent.targetId,known);
      }
      const found:Draft=intent.values?{...NO_DRAFT,values:intent.values}:intent.hasDetails?(await askServer(orgApi(org,'ai/actions/draft'),{question:intent.request,resource,operation,consent:true},75000)).draft:NO_DRAFT;
      setDraft(found);
      if(operation==='create'){
        setPrefill(found.values);
        if(!intent.hasDetails||found.questions.length&&!intent.values){setStep('details');setForm(true);return;}
        return prepare({...initialValues({...def,fields:fields()},undefined,undefined,config.tax),...found.values},null,found.values);
      }
      if(found.complete&&found.candidates.length===1)return pick(found.candidates[0].id,found);
      // "Change its phone number" names nobody: offer what this chat last showed.
      if(!found.candidates.length&&!found.targetQuery&&recent?.length)setDraft({...found,candidates:recent.map(r=>({id:r.id,title:r.title,number:r.detail,status:''})),complete:false});
      setStep('choose');
    });
  // The request is read once; later steps start from a button.
  },[config]);
  const fields=()=>visibleFields(def,config).filter(f=>!f.readOnly);

  async function cancel(){
    // An unapproved proposal also expires by itself, so a failure here is harmless.
    if(proposal&&step==='review')void askServer(orgApi(org,`ai/actions/${proposal.id}`),{cancel:true},15000).catch(()=>{});
    setProblem(null);setForm(false);setStep('cancelled');
  }
  function edit(){
    if(proposal)void askServer(orgApi(org,`ai/actions/${proposal.id}`),{cancel:true},15000).catch(()=>{});
    setProposal(null);setProblem(null);setErrors(undefined);setStep('details');setForm(true);
  }
  async function finished(id:string){
    setSaved(operation==='delete'?'':id);setStep('done');
    await Promise.all(['records','record','overview','related'].map(key=>qc.invalidateQueries({queryKey:[key,org]})));
  }
  const approve=()=>work(async()=>{
    try{const r=await askServer(orgApi(org,`ai/actions/${proposal!.id}`),{approve:true},75000);await finished(r.id);}
    // Never offer the same approval again until the outcome is known.
    catch(e){setNote(problemFrom(e,'No response was received in time.').message);setStep('unsure');}
  });
  const check=()=>work(async()=>{
    const r=await apiGet(orgApi(org,`ai/actions/${proposal!.id}`));
    if(r.state==='succeeded')return finished(row?.id||proposal!.id);
    setNote(['pending','failed','cancelled'].includes(r.state)?'No records were changed. You can submit the request again.':'The outcome is still unconfirmed. Check the record before submitting the request again.');
  });

  const link=(id:string)=>resource==='projects'?`/${encodeURIComponent(org)}/projects/${encodeURIComponent(id)}`:`/${encodeURIComponent(org)}/m/${resource}?open=${encodeURIComponent(id)}`;
  const byLabel=(label:string)=>def.fields.find(f=>f.label===label);
  const changes=(proposal?.changes||[]).filter(c=>operation==='update'||!empty(c.after));
  const single=operation==='update'&&changes.length===1?inWords(changes[0].label):'';
  const h2=(text:string)=><h2 ref={heading} tabIndex={-1} className="break-words text-lg font-semibold leading-snug tracking-tight text-ink-900 outline-none dark:text-white sm:text-xl">{text}</h2>;
  const close=<Button className={BTN} disabled={busy} onClick={cancel}>Cancel</Button>;

  let body:React.ReactNode=null;
  if(step==='reading')body=problem?null:<Card className={`${PAD} py-5`}><div role="status"><h2 className="flex items-center gap-2.5 text-[15px] font-medium text-ink-900 dark:text-white"><Icon name="Loader2" size={18} className="animate-spin text-brand-600"/>Preparing your change…</h2><p className="mt-1.5 text-[15px]">You will review it before anything is saved.</p></div></Card>;
  else if(step==='choose')body=<Card className={`${PAD} space-y-3 py-5`}>
    {h2(draft.candidates.length?`Select the correct ${one}`:draft.targetQuery?`No ${one} matches “${draft.targetQuery}”`:`Select the ${one} to ${operation==='delete'?'delete':'update'}`)}
    <p className="text-[15px]">{draft.candidates.length?`More than one record may match. You will review the ${operation==='delete'?'deletion':'change'} before it is applied.`:`Search by name or reference number.`}</p>
    {draft.candidates.map(c=><button key={c.id} type="button" disabled={busy} onClick={()=>void work(()=>pick(c.id))} className="block min-h-[56px] w-full rounded-lg bg-slate-100 px-3.5 py-2 text-left transition hover:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50 dark:bg-ink-800 dark:hover:bg-ink-700"><span className="block text-[15px] font-semibold">{c.title}</span><span className="block text-sm muted">{[c.number,c.status&&statusLabel(c.status)].filter(Boolean).join(' · ')}</span></button>)}
    {(!draft.complete||!draft.candidates.length)&&<>{draft.candidates.length>0&&<p className="text-sm muted">More records match. Search if the correct one is not listed.</p>}<SearchSelect org={org} resource={resource} value="" onChange={id=>{if(id)void work(()=>pick(id));}} label={def.singular} placeholder="Search by name or number"/></>}
    <div className="pt-1">{close}</div></Card>;
  else if(step==='details')body=<Card className={`${PAD} space-y-3 py-5`}>{h2(operation==='create'?`Add a ${one}`.replace(/ a (?=[aeiou])/,' an '):`Update ${name}`)}<p className="text-[15px]">Enter the required details, then review them before they are saved.</p><div className="flex flex-wrap gap-2.5 pt-1"><Button variant="primary" className={BTN} disabled={busy} onClick={()=>setForm(true)}>Enter details</Button>{close}</div></Card>;
  else if(step==='review'&&proposal)body=<Card><section aria-label="Change to approve">
    <div className={`${PAD} py-4 sm:py-5`}>{h2(operation==='create'?`Add this ${one}?`:operation==='delete'?`Delete ${name}?`:single?`Update ${name}’s ${single}?`:`Update ${changes.length} fields on ${name}?`)}
      {row&&<p className="mt-1 text-sm muted sm:text-[15px]">{[def.singular,row.number].filter(Boolean).join(' · ')} · <Link href={link(row.id)} target="_blank" className="font-semibold text-brand-800 hover:underline dark:text-brand-300">Open {one}</Link></p>}
      {operation==='delete'&&<p className="mt-2 text-[15px]">The record will be removed from your lists.</p>}</div>
    {operation!=='delete'&&<table className="w-full table-fixed text-left text-[15px]"><thead className="text-sm muted"><tr>{(operation==='update'?['','Current','Proposed']:['','Details']).map((t,i)=><th key={t||'field'} scope="col" className={`pb-1 pt-0 font-medium ${i===0?'w-[28%] pl-3.5 pr-2 sm:w-[30%] sm:pl-5':'pr-3.5 sm:pr-5'}`}>{t||<span className="sr-only">Detail</span>}</th>)}</tr></thead>
      <tbody>{changes.map(c=><tr key={c.label} className="align-top"><th scope="row" className="break-words py-2.5 pl-3.5 pr-2 font-semibold sm:pl-5">{c.label}</th>
        {operation==='update'&&<td className="whitespace-pre-wrap break-words py-2.5 pr-3.5 muted sm:pr-5">{display(c.before,byLabel(c.label),currency)}</td>}
        <td className="whitespace-pre-wrap break-words py-2.5 pr-3.5 font-semibold sm:pr-5">{display(c.after,byLabel(c.label),currency)}</td></tr>)}</tbody></table>}
    <div className={`${PAD} flex flex-wrap items-center gap-2.5 pb-5 pt-3`}>
      <Button variant={operation==='delete'?'danger':'primary'} className={`${BTN} w-full sm:w-auto`} loading={busy} onClick={approve}>{operation==='create'?`Add ${one}`:operation==='delete'?`Delete ${one}`:'Approve change'}</Button>
      {operation!=='delete'&&<Button className={`${BTN} flex-1 sm:flex-none`} disabled={busy} onClick={edit}>Edit</Button>}
      <Button className={`${BTN} flex-1 sm:flex-none`} disabled={busy} onClick={cancel}>Cancel</Button>
      <span className="w-full text-sm muted sm:w-auto">No changes are made until you approve.</span></div>
  </section></Card>;
  else if(step==='unsure')body=<Card className={`${PAD} space-y-2 py-5`}><div role="alert" className="space-y-2">{h2('Outcome not confirmed')}<p className="text-[15px]">{note}</p></div><div className="flex flex-wrap gap-2.5 pt-2"><Button variant="primary" className={BTN} loading={busy} onClick={check}>Check status</Button>{row&&<Link href={link(row.id)} className={`btn-outline ${BTN}`}>Open {one}</Link>}</div></Card>;
  else if(step==='done')body=<Card className={`${PAD} space-y-2 py-5`}><div role="status" className="space-y-1.5">{h2(operation==='create'?`${def.singular} added`:operation==='delete'?`${name} deleted`:single?`${name}’s ${single} updated`:`${name} updated`)}{single&&<p className="break-words text-[15px]">New value: {display(changes[0].after,byLabel(changes[0].label),currency)}</p>}</div>{saved&&<div className="pt-2"><Link href={link(saved)} className={`btn-outline ${BTN}`}>Open {one}</Link></div>}</Card>;

  else if(step==='cancelled')body=<p role="status" className="text-[15px] muted">Change cancelled. No records were changed.</p>;

  return <div className="space-y-4">
    {problem&&<MylaProblem problem={problem}>{step==='reading'&&<>{problem.code!=='MYLA_LIMIT'&&<Button className={BTN} onClick={()=>setStep(operation==='create'?'details':'choose')}>Enter manually</Button>}{close}</>}</MylaProblem>}
    {body}
    {config&&<RecordForm def={{...def,fields:fields()}} open={form} org={org} initial={row} prefill={prefill} refs={{}} submitting={busy} serverErrors={errors} reviewOnly onSubmit={v=>void work(()=>prepare(v,row,draft.values))} onClose={()=>{if(!busy)setForm(false);}}/>}
  </div>;
}
