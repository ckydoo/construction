import type {AuthCtx} from './auth';
import {RESOURCES} from './resources';
import {billingGuard,readGuard,writeGuard,deleteGuard,capabilityGuard} from './guard';
import {buildScope} from './access';
import {getRecord,validate,validateRefs} from './records';
import {visibleFields} from './module-visibility';
import {recordInvariantErrors} from './record-invariants';
import {validateWorkflowCreate,validateWorkflowTransition} from './workflow';
import {financialTotalsPatch,normaliseLines} from './financial';
export type MylaOperation='create'|'update'|'delete';
export class MylaActionError extends Error{constructor(message:string,public status=400,public errors?:Record<string,string>){super(message);}}
export async function actionGuard(a:AuthCtx,resource:string,operation:MylaOperation){
 if(a.temporaryPassword)throw new MylaActionError('Change your temporary password first.',403);
 const g=billingGuard(a,{write:true})||readGuard(a.config,a.role,resource)||(operation==='delete'?deleteGuard(a.config,a.role,resource):writeGuard(a.config,a.role,resource))||capabilityGuard(a.role,`records.${operation}`);
 if(g)throw new MylaActionError((await g.json()).error,g.status);
}
/** Drafting never writes records. Fields come from reviewed forms, not generated IDs. */
export async function prepareMylaAction(a:AuthCtx,input:any){
 if(!input||!['create','update','delete'].includes(input.operation))throw new MylaActionError('Choose create, update or delete.');
 const operation=input.operation as MylaOperation;
 const def=RESOURCES.find(r=>r.id===input.resource);if(!def)throw new MylaActionError('Unknown register.');
 await actionGuard(a,def.id,operation);
 const scope=await buildScope(a);
 const prior=operation==='create'?null:await getRecord(a.orgId,def.id,String(input.targetId||''),scope);
 if(operation!=='create'&&!prior)throw new MylaActionError('Record not found or unavailable.',404);
 if(prior&&(!input.expectedUpdatedAt||input.expectedUpdatedAt!==prior.updatedAt))throw new MylaActionError('This record changed. Reload it before preparing a proposal.',409);
 const fields=visibleFields(def,a.config).filter(f=>!f.readOnly);
 const supplied=input.values??{};
 if(typeof supplied!=='object'||Array.isArray(supplied))throw new MylaActionError('Invalid proposed fields.');
 const payload:Record<string,any>={};
 if(operation!=='delete'){
  for(const [key,value] of Object.entries(supplied)){
   if(!fields.some(f=>f.key===key))throw new MylaActionError('A proposed field is not editable with your access.');
   if(!prior||JSON.stringify(prior[key]??null)!==JSON.stringify(value??null))payload[key]=value;
  }
  if(operation==='update'&&!Object.keys(payload).length)throw new MylaActionError('No changes to review.');
  const merged={...prior,...payload};
  if(operation==='create'&&!merged.status)payload.status=merged.status=def.statusOptions?.[0]||undefined;
  const transition=operation==='create'?validateWorkflowCreate(def.id,String(merged.status||''),a.role):validateWorkflowTransition(def.id,String(prior?.status||''),String(merged.status||''),a.role);
  if(!transition.ok)throw new MylaActionError(transition.error,transition.status);
  const lines=normaliseLines(merged.items);
  const derived=financialTotalsPatch(def.id,merged,lines);
  for(const [key,value] of Object.entries(derived))if(fields.some(f=>f.key===key))payload[key]=value;
  const v=validate(def,{...merged,...derived});
  const errors={...v.errors,...recordInvariantErrors(def.id,v.clean,prior?.status)};
  for(const f of fields.filter(f=>f.type==='ref'&&payload[f.key])){
   if(readGuard(a.config,a.role,f.ref!)||!await getRecord(a.orgId,f.ref!,String(payload[f.key]),scope))errors[f.key]='Select an accessible linked record in this workspace.';
  }
  Object.assign(errors,await validateRefs(a.orgId,def,v.clean));
  if(Object.keys(errors).length)throw new MylaActionError('Complete the proposal before review.',400,errors);
 }
 const changes=fields.filter(f=>Object.hasOwn(payload,f.key)).map(f=>({label:f.label,before:prior?.[f.key]??null,after:payload[f.key]??null}));
 for(const f of fields.filter(f=>f.type==='ref')){
  const change=changes.find(c=>c.label===f.label);if(!change)continue;
  for(const side of ['before','after'] as const){
   const value=change[side];if(!value)continue;
   const linked=readGuard(a.config,a.role,f.ref!)?null:await getRecord(a.orgId,f.ref!,String(value),scope);
   change[side]=linked?`${linked.number||''} ${linked.title||linked.name||'Linked record'} (${linked.id})`.trim():'Linked record unavailable';
  }
 }
 return {operation,resource:def.id,targetId:prior?.id||null,expectedUpdatedAt:prior?.updatedAt||null,payload,
 review:{operation,register:def.label,record:prior?`${prior.number||''} ${prior.title||prior[def.titleKey]||''}`.trim():'New record',changes,warning:operation==='delete'?'This will soft-delete this exact record. Existing business controls still apply.':'Nothing changes until you approve this exact proposal.'}};
}
