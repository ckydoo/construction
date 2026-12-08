import type {ResourceDef,Field} from './resources';
import {visibleFields,type ConfigLike} from './module-visibility';
import {validateFields} from './field-validation';
import type {MylaOperation} from './myla-actions';
export type ConversationDraft={targetQuery:string;values:Record<string,unknown>;questions:string[]};
/** Only literal scalar values can be copied from a request. References, line
 * items and workflow attestations require an explicit selection/review form. */
export function conversationalFields(def:ResourceDef,config:ConfigLike):Field[]{
 return visibleFields(def,config).filter(f=>!f.readOnly&&!['ref','items','tags','datetime'].includes(f.type)&&!['submissionReviewed','amountPaid'].includes(f.key));
}
export function conversationSchema(def:ResourceDef,config:ConfigLike){
 return conversationalFields(def,config).map(f=>({key:f.key,label:f.label,type:f.type,...(f.options?{options:f.options}:{}),required:!!f.required}));
}
const object=(x:unknown):x is Record<string,any>=>!!x&&typeof x==='object'&&!Array.isArray(x);
export function parseConversationDraft(raw:unknown,question:string,operation:MylaOperation,def:ResourceDef,config:ConfigLike):ConversationDraft{
 if(!object(raw)||Object.keys(raw).some(k=>!['targetQuery','changes','questions'].includes(k))||typeof raw.targetQuery!=='string'||!Array.isArray(raw.changes)||raw.changes.length>20)throw new Error('Invalid action draft');
 const fields=conversationalFields(def,config),values:Record<string,unknown>={};
 const questions:string[]=[];
 const targetQuery=raw.targetQuery.trim();
 if(targetQuery && (targetQuery.length<2||targetQuery.length>120||!question.includes(targetQuery)))throw new Error('Target must be quoted from the request');
 if(operation==='create'&&targetQuery)throw new Error('Create cannot target an existing record');
 if(operation==='delete'&&raw.changes.length)throw new Error('Delete cannot include field edits');
 for(const c of raw.changes){
  if(!object(c)||Object.keys(c).some(k=>!['field','value','evidence'].includes(k))||typeof c.field!=='string'||typeof c.evidence!=='string'||!c.evidence.trim()||!question.includes(c.evidence)||Object.hasOwn(values,c.field))throw new Error('Ungrounded field change');
  const f=fields.find(x=>x.key===c.field);if(!f)throw new Error('Field requires manual review');
  const evidence=c.evidence.trim();let value=c.value;
  if(['number','currency','percent'].includes(f.type)){
   if(!/^-?\d+(?:\.\d+)?$/.test(evidence)||typeof value!=='number'||!Number.isFinite(value)||Number(evidence)!==value)throw new Error('Number was not explicitly supplied');
  }else if(f.type==='boolean'){
   if(typeof value!=='boolean'||evidence.toLowerCase()!==(value?'true':'false'))throw new Error('Boolean needs an explicit choice');
  }else if(f.type==='select'){
   if(typeof value!=='string'||!f.options?.includes(value)||value.toLowerCase()!==evidence.toLowerCase())throw new Error('Option needs an explicit choice');
  }else{
   if(typeof value!=='string'||value!==evidence)throw new Error('Text was not supplied verbatim');
  }
  const checked=validateFields({fields:[f]},{[f.key]:value});if(!checked.ok)throw new Error('Invalid field value');
  values[f.key]=checked.clean[f.key];
 }
 // Questions are fixed server messages, never untrusted model instructions.
 if(operation!=='create'&&!targetQuery)questions.push('Which exact record should be changed? Select it from the register.');
 if(operation!=='delete'&&!Object.keys(values).length)questions.push('No supported field values were explicitly supplied. Complete the fields before review.');
 for(const f of visibleFields(def,config).filter(f=>f.required&&!f.readOnly))if(operation==='create'&&!Object.hasOwn(values,f.key))questions.push(`Provide ${f.label}.`);
 return {targetQuery,values,questions};
}
export function escapeLikeLiteral(value:string){return value.replace(/[\\%_]/g,'\\$&');}
