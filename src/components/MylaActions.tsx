'use client';
import {useEffect,useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {apiGet,orgApi} from '@/lib/client';
import {RESOURCES} from '@/lib/resources';
import {canRead,canWrite,canDelete,canCapability} from '@/lib/catalog';
import {resourceFullyEnabled,visibleFields} from '@/lib/module-visibility';
import RecordForm,{initialValues} from './RecordForm';
import SearchSelect from './SearchSelect';
import {Button,Card,Drawer} from './ui';
const display=(v:unknown)=>v==null||v===''?'Not recorded':typeof v==='object'?JSON.stringify(v,null,2):String(v);
export default function MylaActions({org,onBusyChange,onDirtyChange,intent}:{intent?:{resource:string;operation:'create'|'update'|'delete';request?:string};org:string;onBusyChange:(v:boolean)=>void;onDirtyChange:(v:boolean)=>void}){
 const {data:meta}:any=useQuery({queryKey:['meta',org],queryFn:()=>apiGet(orgApi(org,'meta'))});const qc=useQueryClient();
 const [operation,setOperation]=useState<'create'|'update'|'delete'>('create'),[resource,setResource]=useState(''),[target,setTarget]=useState('');
 const [initial,setInitial]=useState<any>(null),[form,setForm]=useState(false),[proposal,setProposal]=useState<any>(null),[errors,setErrors]=useState<any>(),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const [draft,setDraft]=useState<any>(null),[resultLink,setResultLink]=useState('');
 const lock=useRef(false);
 const config=meta?.config||{modules:[],resources:[]},role=meta?.role||'';
 const defs=RESOURCES.filter(d=>resourceFullyEnabled(config,d.id)&&canRead(role,d.id)&&canCapability(role,`records.${operation}`)&&(operation==='delete'?canDelete(role,d.id):canWrite(role,d.id)));
 useEffect(()=>{if(intent&&!lock.current&&!proposal&&!form){setOperation(intent.operation);setResource(intent.resource);setTarget('');setDraft(null);setResultLink('');setMessage('Complete the fields below; no changes have been made.');}},[intent]); // do not overwrite an open review
 const def=defs.find(d=>d.id===resource);
 function working(v:boolean){lock.current=v;setBusy(v);onBusyChange(v);}
 async function send(path:string,body:any){const res=await fetch(orgApi(org,path),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});const data=await res.json();if(!res.ok){setErrors(data.errors);throw new Error(data.error||'Request failed.');}return data;}
 async function draftRequest(){
  if(!intent?.request||lock.current||form||proposal)return;working(true);setMessage('');setDraft(null);setTarget('');
  try{const data=await send('ai/actions/draft',{question:intent.request,resource,operation,consent:true});setDraft(data.draft);onDirtyChange(true);
   const candidates=data.draft.candidates||[];
   if(data.draft.complete&&candidates.length===1)setTarget(candidates[0].id);
   setMessage(operation==='create'?'Explicit values are ready. Complete any missing fields, then review.':candidates.length>1?'Multiple matching records found. Choose the intended record; none was changed.':candidates.length===1&&data.draft.complete?'One matching record found. Verify it before reviewing changes.':'No unique match confirmed. Search and select the exact record; no record was changed.');
  }catch(e){setMessage(e instanceof Error?e.message:'Draft unavailable.');}finally{working(false);}
 }
 async function prepare(values:any={},row=initial){
  if(lock.current)return;working(true);setMessage('');setErrors(undefined);
  try{
   const baseline=operation==='update'&&def?initialValues(def,row,undefined,config.tax):{};
   const edited=operation==='update'?Object.fromEntries(Object.entries(values).filter(([key,value])=>Object.hasOwn(draft?.values||{},key)||JSON.stringify(value??'')!==JSON.stringify(baseline[key]??''))):values;
   const data=await send('ai/actions',{operation,resource,targetId:row?.id,expectedUpdatedAt:row?.updatedAt,values:edited});setProposal(data.proposal);setForm(false);onDirtyChange(true);}
  catch(e){setMessage(e instanceof Error?e.message:'Could not prepare review.');}finally{working(false);}
 }
 async function begin(){
  if(!def||lock.current)return;setMessage('');setErrors(undefined);
  if(operation==='create'){setInitial(null);setForm(true);onDirtyChange(true);return;}
  working(true);let row:any;
  try{row=(await apiGet(orgApi(org,`records/${resource}/${encodeURIComponent(target)}`))).row;setInitial(row);}catch(e){setMessage(e instanceof Error?e.message:'Record unavailable.');return;}finally{working(false);}
  if(operation==='delete')await prepare({},row);else{setForm(true);onDirtyChange(true);}
 }
 async function checkOutcome(){
  if(!proposal||lock.current)return;working(true);
  try{const outcome=await apiGet(orgApi(org,`ai/actions/${proposal.id}`));setProposal((p:any)=>p?{...p,state:outcome.state}:p);setMessage(`Proposal status: ${outcome.state}. ${outcome.warning||'No action was retried.'}`);if(outcome.record?.href)setResultLink(outcome.record.href);}
  catch(e){setMessage(e instanceof Error?e.message:'Outcome unavailable. Check the register.');}finally{working(false);}
 }
 async function decide(approve:boolean){
  if(!proposal||lock.current)return;working(true);setMessage('');
  try{const result=await send(`ai/actions/${proposal.id}`,approve?{approve:true}:{cancel:true});setProposal(null);onDirtyChange(false);setResultLink(result.ok?`/${encodeURIComponent(org)}/m/${encodeURIComponent(result.resource)}${result.operation==='delete'?'':`?open=${encodeURIComponent(result.id)}`}`:'');setMessage(result.cancelled?'Proposal cancelled. Nothing changed.':`Approved ${result.operation} completed. Check the register for the saved record.`);await qc.invalidateQueries({queryKey:['records',org]});}
  catch(e){if(approve)setProposal((p:any)=>p?{...p,state:'unknown'}:p);setMessage(`${e instanceof Error?e.message:'Outcome unknown.'} Check the register before preparing a replacement action.`);}
  finally{if(!approve){setProposal(null);onDirtyChange(false);}working(false);}
 }
 return <Card className="p-5 space-y-4"><div><h3 className="font-semibold">Create, update or delete with approval</h3><p className="text-xs muted mt-1">Choose the exact record and complete its fields. Nothing changes until you approve the review. Existing permissions and business approvals still apply.</p></div>
  <div className="grid gap-3 sm:grid-cols-3"><label className="text-sm">Action<select className="select mt-1" disabled={busy||!!proposal} value={operation} onChange={e=>{setOperation(e.target.value as any);setResource('');setTarget('');setDraft(null);}}><option value="create">Create</option><option value="update">Update</option><option value="delete">Soft delete</option></select></label>
  <label className="text-sm">Register<select className="select mt-1" disabled={busy||!!proposal} value={resource} onChange={e=>{setResource(e.target.value);setTarget('');setDraft(null);}}><option value="">Select a register</option>{defs.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}</select></label>
  {def&&operation!=='create'&&<div><label className="text-sm">Record</label><SearchSelect org={org} resource={resource} value={target} onChange={setTarget} label="Record" placeholder="Select the exact record"/></div>}</div>
  {intent?.request&&intent.resource===resource&&intent.operation===operation&&<Button disabled={busy||!!proposal||form||!def} onClick={draftRequest}>Draft from my request</Button>}
  {draft&&<div className="space-y-2 rounded border divider p-3"><p className="text-sm font-semibold">Proposed values from your request — not saved</p>{Object.entries(draft.values||{}).map(([key,value])=><p key={key} className="text-sm break-words">{def?.fields.find(f=>f.key===key)?.label||key}: {display(value)}</p>)}{draft.questions?.map((q:string)=><p key={q} className="text-xs muted">{q}</p>)}{draft.candidates?.length>0&&<label className="block text-sm">Matching records<select className="select mt-1" value={target} onChange={e=>setTarget(e.target.value)} disabled={busy||!!proposal}><option value="">Choose the exact record</option>{draft.candidates.map((c:any)=><option key={c.id} value={c.id}>{c.number} · {c.title} · {c.status}</option>)}</select></label>}{draft.complete===false&&<p className="text-xs muted">Search results are incomplete. Refine the record name or select it explicitly.</p>}</div>}
  <Button disabled={!def||busy||!!proposal||(operation!=='create'&&!target)} onClick={begin}>Prepare {operation}</Button>
  {resultLink&&<a className="text-sm underline" href={resultLink}>Open saved record / register</a>}
  {message&&<p role="status" className="text-sm">{message}</p>}
  {def&&<RecordForm def={{...def,fields:visibleFields(def,config).filter(f=>!f.readOnly)}} open={form} org={org} initial={initial} prefill={draft?.values} refs={{}} submitting={busy} serverErrors={errors} reviewOnly onSubmit={prepare} onClose={()=>{if(!busy){setForm(false);onDirtyChange(false);}}}/>}
  <Drawer open={!!proposal} onClose={()=>{if(!busy)void decide(false);}} title="Review and approve this action" subtitle={proposal?`${proposal.operation.toUpperCase()} · ${proposal.register} · ${proposal.record}`:''}
   footer={<div className="flex justify-end gap-3"><Button disabled={busy} onClick={()=>decide(false)}>Cancel proposal</Button><Button disabled={busy} onClick={checkOutcome}>Check outcome</Button><Button variant="primary" loading={busy} disabled={!!proposal?.state&&proposal.state!=='pending'} onClick={()=>decide(true)}>Approve {proposal?.operation}</Button></div>}>
   {proposal&&<div className="p-5 space-y-4"><p>{proposal.warning}</p><p className="text-xs muted">Expires {new Date(proposal.expiresAt).toLocaleTimeString()}. Approval is limited to you and these exact changes.</p>{proposal.changes.map((c:any)=><div key={c.label} className="rounded border divider p-3"><h4 className="font-semibold text-sm">{c.label}</h4>{proposal.operation==='update'&&<p className="text-xs muted whitespace-pre-wrap break-words">Before: {display(c.before)}</p>}<p className="text-sm whitespace-pre-wrap break-words">After: {display(c.after)}</p></div>)}{message&&<p role="alert" className="text-sm">{message}</p>}</div>}
  </Drawer>
 </Card>;
}
