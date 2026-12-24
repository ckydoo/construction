import {RESOURCES} from './resources';
import {canRead,ROLE_RULES} from './catalog';
import type {DocSummary} from './doc-read';
import {resourceFullyEnabled,type ConfigLike} from './module-visibility';
export const MYLA_RESOURCES=RESOURCES.map(r=>r.id);
export type MylaResource=typeof MYLA_RESOURCES[number];
export const MYLA_LABELS:Record<MylaResource,string>={...Object.fromEntries(RESOURCES.map(r=>[r.id,r.label])),clients:'Clients',estimates:'Quotations',arInvoices:'Invoices',projects:'Jobs',tasks:'Tasks'};
export function mylaCatalogue(allowed:MylaResource[]){return RESOURCES.filter(r=>allowed.includes(r.id)).map(r=>({id:r.id,label:MYLA_LABELS[r.id],description:r.description}));}
export function mylaResources(role:string,config:ConfigLike):MylaResource[]{
  return Object.hasOwn(ROLE_RULES,role)?MYLA_RESOURCES.filter(r=>resourceFullyEnabled(config,r)&&canRead(role,r)):[];
}
export type MylaPlan={resource:MylaResource|null;filter:'recent'|'search'|'overdue'|'unpaid'|'awaiting'|'count'|'prepare-create'|'prepare-update'|'prepare-delete';query:string};
// Exact built-in prompts only: never silently drop extra user constraints.
export function builtInMylaPlan(question:string):MylaPlan|null{
  const key=question.trim().toLowerCase().replace(/[?!.]+$/, '').trim();
  const aliases:Record<string,MylaResource>={clients:'clients',customers:'clients',quotations:'estimates',quotes:'estimates',invoices:'arInvoices',jobs:'projects',projects:'projects',tasks:'tasks'};
  for(const r of RESOURCES){aliases[r.label.toLowerCase()]=r.id;aliases[r.singular.toLowerCase()]=r.id;}
  const action=key.match(/^(create|add|update|edit|delete|remove) (?:a |an |new )?(.+)$/);
  if(action&&Object.hasOwn(aliases,action[2])){const verb=['create','add'].includes(action[1])?'create':['update','edit'].includes(action[1])?'update':'delete';return {resource:aliases[action[2]],filter:`prepare-${verb}`,query:''};}
  const count = key.match(/^(?:how many (.+) do we have|count (.+))$/);
  const noun=count?.[1]||count?.[2];
  if(noun&&Object.hasOwn(aliases,noun))return {resource:aliases[noun],filter:'count',query:''};
  const plans:Record<string,MylaPlan>={
    'which invoices are overdue':{resource:'arInvoices',filter:'overdue',query:''},
    'show overdue tasks':{resource:'tasks',filter:'overdue',query:''},
    'which quotations are awaiting a decision':{resource:'estimates',filter:'awaiting',query:''},
    'which invoices are unpaid':{resource:'arInvoices',filter:'unpaid',query:''},
  };
  const recent=key.match(/^show my recent (.+)$/)?.[1];
  if(recent&&Object.hasOwn(aliases,recent))return {resource:aliases[recent],filter:'recent',query:''};
  return Object.hasOwn(plans,key)?{...plans[key]}:null;
}
export function mylaServiceFailure(status:number,body?:unknown){
  const detail=body&&typeof body==='object'&&typeof (body as any).error==='string'?(body as any).error:'';
  let code='MYLA_SERVICE';
  let message='Myla’s AI service could not complete this request.';
  if(status===429){code='MYLA_LIMIT';message='The workspace AI limit has been reached.';}
  else if(status===401||status===403){code='MYLA_CONNECTION';message='Myla’s secure connection needs administrator attention.';}
  else if(status===404){code='MYLA_ENDPOINT';message='Myla’s AI backend could not be reached.';}
  else if(status===400){code='MYLA_REQUEST';message='Myla’s backend rejected the request format.';}
  else if(status===503){code='MYLA_SETUP';message='Myla’s AI service is not ready.';}
  // Only fixed labels leave the server; never echo arbitrary backend content.
  if(detail==='Invalid workspace')code='MYLA_WORKSPACE';
  else if(detail.startsWith('AI usage controls are not ready.'))code='MYLA_USAGE_SETUP';
  else if(detail.startsWith('AI is not configured yet. Ask your administrator to add OPENROUTER_API_KEY'))code='MYLA_KEY_SETUP';
  else if(detail.startsWith('AI is configured for free models only.'))code='MYLA_MODEL_SETUP';
  else if(detail.startsWith('AI provider is unavailable.'))code='MYLA_GENERATION';
  else if(detail.startsWith('AI returned an incomplete response.'))code='MYLA_INCOMPLETE';
  const providerCode=body&&typeof body==='object'?(body as any).code:null;
  const providerMessages:Record<string,string>={
    MYLA_PROVIDER_REQUEST:'The AI service rejected the request format. Administrator attention is needed.',
    MYLA_PROVIDER_AUTH:'The AI service rejected its configured credential. Administrator attention is needed.',
    MYLA_PROVIDER_ACCOUNT:'The AI service reported an account restriction. No additional paid retry was attempted.',
    MYLA_PROVIDER_POLICY:'The AI service blocked this request under its access policy.',
    MYLA_PROVIDER_ROUTING:'No AI endpoint matched the configured model and privacy requirements.',
    MYLA_PROVIDER_TIMEOUT:'The AI service timed out. Try again later.',
    MYLA_PROVIDER_LIMIT:'The AI provider is rate-limited. This is separate from your workspace daily allowance; try again later.',
    MYLA_PROVIDER_UNAVAILABLE:'The AI service is temporarily unavailable.'
  };
  if(typeof providerCode==='string'&&Object.hasOwn(providerMessages,providerCode)){code=providerCode;message=providerMessages[providerCode];}
  return {code,error:`${message} Support code: ${code}. Nothing was saved or sent.`};
}
/** The AI service failed; `body` is safe to show. */
export class MylaServiceError extends Error{constructor(public body:{error:string;code:string},public status:number){super(body.error);}}
export function parseMylaPlan(raw:unknown):MylaPlan{
  if(!raw||typeof raw!=='object')throw new Error('Please name a register you can access and the record or count you need.');
  const p=raw as Record<string,unknown>;
  if(Object.keys(p).some(k=>!['resource','filter','query'].includes(k)))throw new Error('Unsupported request constraints.');
  if(p.resource===null)return {resource:null,filter:'recent',query:''};
  if(!MYLA_RESOURCES.includes(p.resource as MylaResource)||!['recent','search','overdue','unpaid','awaiting','count','prepare-create','prepare-update','prepare-delete'].includes(String(p.filter)))throw new Error('Please name a register you can access and the record or count you need.');
  const resource=p.resource as MylaResource,filter=p.filter as MylaPlan['filter'];
  if(p.query!=null&&(typeof p.query!=='string'||p.query.length>80))throw new Error('Please shorten the record name or number.');
  if(filter==='unpaid'&&resource!=='arInvoices'||filter==='awaiting'&&resource!=='estimates'||filter==='overdue'&&!['arInvoices','tasks'].includes(resource))throw new Error('Try asking for overdue invoices or tasks, unpaid invoices, or quotations awaiting a decision.');
  if(filter!=='search' && p.query != null && p.query !== '')throw new Error('This request combines unsupported filters.');
  const query=typeof p.query==='string'?p.query.replace(/[,()%*\\'"\r\n]/g,' ').replace(/\s+/g,' ').trim().slice(0,80):'';
  if(filter==='search'&&query.length<2)throw new Error('Include a record number or a few words from its name.');
  return {resource,filter,query};
}
export function matchesMylaPlan(row:Record<string,any>,plan:MylaPlan,today:string){
  if(plan.filter==='overdue'){
    const date=plan.resource==='tasks'?row.plannedEnd:row.dueDate;
    const eligible=plan.resource==='tasks'?['NOT_STARTED','IN_PROGRESS','ON_HOLD'].includes(row.status):['ISSUED','PARTIALLY_PAID','OVERDUE'].includes(row.status);
    return eligible&&typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&date<today;
  }
  if(plan.filter==='unpaid')return ['ISSUED','PARTIALLY_PAID','OVERDUE'].includes(row.status);
  if(plan.filter==='awaiting')return ['SUBMITTED','INTERNAL_REVIEW'].includes(row.status);
  return true;
}
export function mylaRecordLink(org:string,resource:MylaResource,id:string){
  return resource==='projects'?`/${encodeURIComponent(org)}/projects/${encodeURIComponent(id)}`:`/${encodeURIComponent(org)}/m/${resource}?open=${encodeURIComponent(id)}`;
}
export type MylaRecord={id:string;title:string;detail:string;amount:string;href:string};
export type MylaIntent={resource:string;operation:'create'|'update'|'delete';request:string;hasDetails:boolean;
  /** Set when the conversation already settled the record and the stated values. */
  values?:Record<string,unknown>;targetId?:string};
/** What a written answer was based on, so it is only shown again to someone who
 * may still see all of it. `projects` is null for someone who saw every job. */
export type MylaBasis={registers:string[];role:string;entity:string|null;projects:string[]|null};
/** `resource`, `filter` and `query` are the search that ran, so a follow-up can
 * build on it. `steps` are the checks that really happened, in order. */
export type MylaAnswer={actionIntent?:MylaIntent;answer:string;note?:string;checkedAt:string;records:MylaRecord[];register?:{label:string;href:string};resource?:string;filter?:string;query?:string;steps?:string[];missing?:number;
  /** A written reply: `answer` is simple Markdown and `links` are the records it names. */
  chat?:true;links?:{text:string;href:string}[];basis?:MylaBasis;
  /** What was found in files the person sent. */
  doc?:DocSummary};
export type MylaChatSummary={id:string;title:string;updatedAt:string};
export type MylaOutcome={state:'none'|'pending'|'executing'|'succeeded'|'failed'|'unknown'|'cancelled';title:string;href:string};
export type MylaTurn={id:string;question:string;reply:MylaAnswer;outcome?:MylaOutcome};
/** Follow-ups that Myla answers without the AI service. */
export function mylaFollowUps(resource?:string,filter?:string):string[]{
  if(!resource||!MYLA_RESOURCES.includes(resource))return [];
  const many=MYLA_LABELS[resource].toLowerCase();
  const all:[string,string][]=[
    ...(resource==='arInvoices'?[['overdue','Which invoices are overdue?'],['unpaid','Which invoices are unpaid?']] as [string,string][]:[]),
    ...(resource==='estimates'?[['awaiting','Which quotations are awaiting a decision?']] as [string,string][]:[]),
    ...(resource==='tasks'?[['overdue','Show overdue tasks']] as [string,string][]:[]),
    ['recent',`Show my recent ${many}`],['count',`How many ${many} do we have?`],
  ];
  return all.filter(([f,text])=>f!==filter&&builtInMylaPlan(text)).map(([,text])=>text).slice(0,3);
}
/** One plain heading for each kind of lookup. `more` means older records exist
 * that were not checked, so the count is a minimum. */
export function mylaHeadline(plan:MylaPlan,count:number,more:boolean):string{
  const resource=plan.resource!,one=(RESOURCES.find(r=>r.id===resource)?.singular||'record').toLowerCase(),many=MYLA_LABELS[resource].toLowerCase();
  const thing=count===1?one:many,n=`${more&&count?'At least ':''}${count}`,is=count===1?'is':'are';
  if(plan.filter==='count')return `You have ${count} ${thing}`;
  if(plan.filter==='search')return count?`${n} ${thing} ${count===1?'matches':'match'} “${plan.query}”`:`No ${one} matches “${plan.query}”`;
  if(plan.filter==='overdue')return count?`${n} ${thing} ${is} overdue`:`No ${many} are overdue`;
  if(plan.filter==='unpaid')return count?`${n} ${thing} ${is} unpaid`:`No ${many} are unpaid`;
  if(plan.filter==='awaiting')return count?`${n} ${thing} ${is} awaiting a decision`:`No ${many} are awaiting a decision`;
  return count?`Your newest ${many}`:`No ${many} yet`;
}
