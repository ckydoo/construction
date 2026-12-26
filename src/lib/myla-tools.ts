/* What Myla's AI model may look up. Each tool reads through the same access
 * rules as the rest of the app, so the model can only be given records that the
 * person asking could open themselves. Sums are worked out here, never by the
 * model. Nothing in this file writes a record. */
import type {AuthCtx} from './auth';
import {buildScope,rowsForScoped,type Scope} from './access';
import {canRead,isExternal,seesProfit} from './catalog';
import {hasRate,normaliseCurrencyConfig,toBase} from './currency';
import {validateFields} from './field-validation';
import {loadJobProfitability} from './job-profitability';
import {visibleFields,moduleEnabled,resourceFullyEnabled} from './module-visibility';
import {actionGuard,MylaActionError} from './myla-actions';
import {conversationalFields} from './myla-conversation';
import {MYLA_LABELS,mylaRecordLink,type MylaIntent,type MylaRecord,type MylaResource} from './ask-myla';
import {askDocs} from './doc-reader';
import {DocError} from './doc-parts';
import {storageBucket} from './files';
import {portalDef} from './portal';
import {supabase} from './supabase';
import {RESOURCES,type Field,type ResourceDef} from './resources';

/** Personal and banking identifiers never leave Myla, whoever asks. */
export const WITHHELD=new Set(['nationalId','emergencyContact','bankAccount','approvalActorId']);
/** How the company built up a price is not for a client or subcontractor login. */
const OWN_COSTS=new Set(['labourCost','materialCost','plantCost','subcontractCost','overhead','overheads','overheadPct','contingency','markup','margin','unitCost','profit']);
type Row=Record<string,any>;
type Filter={field:string;op:string;value?:unknown};
const OPS=['is','is_not','contains','more_than','at_least','less_than','at_most','empty','not_empty'];
const NUMERIC=['number','currency','percent'];
const MAX_ROWS=25,MAX_GROUPS=40,TEXT=300;
const bad=(message:string):never=>{throw new MylaActionError(message);};
const blank=(v:unknown)=>v==null||v===''||(Array.isArray(v)&&!v.length);
const round=(n:number)=>Math.round(n*100)/100;
const open=(r:Row)=>!['DRAFT','VOID','PAID'].includes(String(r.status||'').toUpperCase());

/** Facts people ask for that are worked out rather than typed in. */
type Derived=Field&{from:(r:Row,today:string)=>unknown};
const DERIVED:Record<string,Derived[]>={
  arInvoices:[
    {key:'outstanding',label:'Still to be paid',type:'currency',from:r=>open(r)?round(Math.max(0,(Number(r.total)||0)-(Number(r.amountPaid)||0))):0},
    {key:'overdue',label:'Past its due date and not fully paid',type:'boolean',from:(r,t)=>open(r)&&!!r.dueDate&&String(r.dueDate).slice(0,10)<t},
  ],
  apBills:[{key:'overdue',label:'Past its due date and not fully paid',type:'boolean',from:(r,t)=>open(r)&&!!r.dueDate&&String(r.dueDate).slice(0,10)<t}],
  tasks:[{key:'overdue',label:'Past its planned end and not finished',type:'boolean',from:(r,t)=>['NOT_STARTED','IN_PROGRESS','ON_HOLD'].includes(r.status)&&!!r.plannedEnd&&String(r.plannedEnd).slice(0,10)<t}],
};
const COMMON:Field[]=[{key:'number',label:'Reference number',type:'text'},{key:'createdAt',label:'Date added to Myla',type:'date'}];

/** The same rule as the Job costs page. */
export const jobCostsAllowed=(a:AuthCtx,allowed:string[])=>moduleEnabled(a.config,'reports')&&allowed.includes('projects')&&canRead(a.role,'projects')&&seesProfit(a.role);

export type Toolbox=Awaited<ReturnType<typeof mylaToolbox>>;
export async function mylaToolbox(a:AuthCtx,org:string,allowed:MylaResource[],today:string){
  const scope:Scope=await buildScope(a),money=normaliseCurrencyConfig(a.config.currency,a.org.baseCurrency);
  const loaded=new Map<string,Promise<Row[]>>(),used=new Set<string>(),seen=new Map<string,MylaRecord&{resource:string}>();
  const withJobCosts=jobCostsAllowed(a,allowed),outside=isExternal(a.role);
  const fieldsOf=(def:ResourceDef):Field[]=>[...COMMON,...visibleFields(portalDef(def,a.role),a.config).filter(f=>!WITHHELD.has(f.key)&&!(outside&&OWN_COSTS.has(f.key))&&!['items'].includes(f.type)&&(f.type!=='ref'||allowed.includes(f.ref!))),...(DERIVED[def.id]||[])];
  const register=(id:unknown)=>{
    const def=RESOURCES.find(r=>r.id===id);
    // The same words for an unknown register and a forbidden one.
    if(!def||!allowed.includes(def.id))return bad(`The register "${String(id).slice(0,40)}" is not available to this person.`);
    return {def,fields:fieldsOf(def)};
  };
  const rows=(resource:string)=>{
    used.add(resource);
    if(!loaded.has(resource))loaded.set(resource,rowsForScoped(a,scope,resource).then(list=>list.map(r=>{
      const out:Row={...r};for(const d of DERIVED[resource]||[])out[d.key]=d.from(out,today);return out;
    })));
    return loaded.get(resource)!;
  };
  const title=(def:ResourceDef,r:Row)=>String(r[def.titleKey]||r.title||r.number||'Untitled').slice(0,200);
  /** Names of linked records, limited to those this person may open. */
  async function names(fields:Field[]){
    const out=new Map<string,Map<string,string>>();
    await Promise.all([...new Set(fields.filter(f=>f.type==='ref').map(f=>f.ref!))].map(async ref=>{
      const def=RESOURCES.find(r=>r.id===ref)!;out.set(ref,new Map((await rows(ref)).map(r=>[String(r.id),title(def,r)])));
    }));
    return (f:Field,v:unknown)=>f.type==='ref'?blank(v)?null:out.get(f.ref!)?.get(String(v))??'not available':v;
  }
  function pickField(fields:Field[],key:unknown):Field{
    return fields.find(f=>f.key===key)||bad(`There is no field "${String(key).slice(0,40)}" here. Fields: ${fields.map(f=>f.key).join(', ')}.`);
  }
  async function select(def:ResourceDef,fields:Field[],text:unknown,filters:unknown){
    const list:Filter[]=filters==null?[]:Array.isArray(filters)&&filters.length<=8?filters:bad('Use up to 8 filters.');
    const tests=list.map(x=>{const f=pickField(fields,x?.field);if(!OPS.includes(x.op))bad(`Use one of these comparisons: ${OPS.join(', ')}.`);return {f,op:x.op,value:x.value};});
    const show=await names(tests.map(t=>t.f)),low=(v:unknown)=>String(v??'').trim().toLowerCase();
    const words=typeof text==='string'?low(text).split(/\s+/).filter(Boolean):[];
    const searchable=words.length?fields.filter(f=>!NUMERIC.includes(f.type)&&f.type!=='boolean'):[];
    const say=words.length?await names(searchable):null;
    return (await rows(def.id)).filter(r=>{
      if(words.length){const all=low([title(def,r),...searchable.map(f=>say!(f,r[f.key]))].join(' '));if(!words.every(w=>all.includes(w)))return false;}
      return tests.every(({f,op,value})=>{
        const v=show(f,r[f.key]);
        if(op==='empty')return blank(v);if(op==='not_empty')return !blank(v);
        if(Array.isArray(value)&&(op==='is'||op==='is_not')){const hit=value.some(x=>low(x)===low(v));return op==='is'?hit:!hit;}
        if(f.type==='boolean'){const same=!!v===(value===true||low(value)==='true');return op==='is'?same:op==='is_not'?!same:false;}
        if(NUMERIC.includes(f.type)){
          if(blank(v))return op==='is_not';const x=Number(v),y=Number(value);if(!Number.isFinite(y))return bad(`"${f.key}" is a number, so compare it with a number.`);
          return op==='is'?x===y:op==='is_not'?x!==y:op==='more_than'?x>y:op==='at_least'?x>=y:op==='less_than'?x<y:op==='at_most'?x<=y:String(v).includes(String(value));
        }
        // Dates are stored as YYYY-MM-DD, so they compare as text.
        const dated=['date','datetime'].includes(f.type),x=dated?String(v??'').slice(0,10):low(v),y=dated?String(value??'').slice(0,10):low(value);
        if(dated&&op!=='contains'&&!/^\d{4}-\d{2}-\d{2}$/.test(y))bad(`"${f.key}" is a date, so compare it with a date written as YYYY-MM-DD.`);
        if(op==='is')return x===y;if(op==='is_not')return x!==y;if(op==='contains')return x.includes(y);
        if(!x)return false;return op==='more_than'?x>y:op==='at_least'?x>=y:op==='less_than'?x<y:x<=y;
      });
    });
  }
  const hasCurrency=(def:ResourceDef)=>def.fields.some(f=>f.key==='currency');
  const currencyOf=(r:Row)=>String(r.currency||money.base).toUpperCase();
  function note(def:ResourceDef,r:Row){const rec={resource:def.id,id:String(r.id),number:String(r.number||''),title:title(def,r),detail:'',amount:'',href:mylaRecordLink(org,def.id,String(r.id))};seen.set(`${def.id}:${r.id}`,rec);}

  async function find(x:any){
    const {def,fields}=register(x.register);
    const wanted=Array.isArray(x.fields)&&x.fields.length?x.fields.slice(0,20).map((k:unknown)=>pickField(fields,k)):fields.filter(f=>def.columns.includes(f.key)||f.key==='status'||(DERIVED[def.id]||[]).some(d=>d.key===f.key));
    let found=await select(def,fields,x.text,x.filters);
    if(x.sort_by){const f=pickField(fields,x.sort_by),down=x.descending===true,say=await names([f]);
      found=[...found].sort((p,q)=>{const v=say(f,p[f.key]),w=say(f,q[f.key]);if(blank(v)||blank(w))return Number(blank(v))-Number(blank(w));const c=NUMERIC.includes(f.type)?Number(v)-Number(w):String(v).localeCompare(String(w));return down?-c:c;});}
    else found=[...found].sort((p,q)=>String(q.createdAt||'').localeCompare(String(p.createdAt||'')));
    const limit=Math.min(MAX_ROWS,Math.max(1,Math.trunc(Number(x.limit))||10)),top=found.slice(0,limit),say=await names(wanted);
    top.forEach(r=>note(def,r));
    const cash=wanted.some((f:Field)=>f.type==='currency');
    return {register:MYLA_LABELS[def.id],matching:found.length,shown:top.length,records:top.map(r=>({number:r.number||undefined,title:title(def,r),
      ...Object.fromEntries(wanted.filter((f:Field)=>!['number',def.titleKey].includes(f.key)&&!blank(r[f.key])).map((f:Field)=>{const v=say(f,r[f.key]);return [f.key,typeof v==='string'?v.slice(0,TEXT):v];})),
      ...(cash?{currency:currencyOf(r),...(r.currency?{}:{currency_assumed:true})}:{})}))};
  }
  async function detail(x:any){
    const {def,fields}=register(x.register),key=String(x.record||'').trim().toLowerCase();if(!key)bad('Give the reference number or exact name.');
    const all=await rows(def.id),hits=all.filter(r=>String(r.number||'').toLowerCase()===key),match=hits.length?hits:all.filter(r=>title(def,r).toLowerCase()===key);
    if(match.length!==1)return {matching:match.length,message:match.length?'Several records have this name. Use the reference number.':'No record has exactly this number or name. Try find_records.'};
    const r=match[0],say=await names(fields);note(def,r);
    const lines=Array.isArray(r.items)&&visibleFields(portalDef(def,a.role),a.config).some(f=>f.type==='items')?r.items.slice(0,40).map((i:any)=>({description:String(i?.description||'').slice(0,160),quantity:i?.qty,unit:i?.unit,unit_price:i?.unitPrice})):undefined;
    return {register:MYLA_LABELS[def.id],title:title(def,r),currency:currencyOf(r),...Object.fromEntries(fields.filter(f=>!blank(r[f.key])).map(f=>{const v=say(f,r[f.key]);return [f.key,typeof v==='string'?v.slice(0,1500):v];})),...(lines?.length?{lines}:{})};
  }
  async function totals(x:any){
    const {def,fields}=register(x.register),found=await select(def,fields,x.text,x.filters);
    const measures=(Array.isArray(x.measures)?x.measures.slice(0,5):[]).map((m:any)=>{const f=pickField(fields,m?.field);if(!NUMERIC.includes(f.type))bad(`"${f.key}" is not a number, so it cannot be totalled.`);if(!['sum','average','smallest','largest'].includes(m.calculate))bad('Calculate a sum, average, smallest or largest.');return {f,how:m.calculate as string};});
    const by=x.group_by?pickField(fields,x.group_by):null,every=['month','quarter','year'].includes(x.period)?x.period as string:null,say=by?await names([by]):null;
    if(by&&['date','datetime'].includes(by.type)&&!every)bad('Group a date by month, quarter or year.');
    const cash=measures.some((m:any)=>m.f.type==='currency'),groups=new Map<string,{group:string;currency?:string;rows:Row[]}>();
    for(const r of found){
      let g='All';
      if(by){const v=say!(by,r[by.key]);g=blank(v)?'Not set':String(v);if(every&&!blank(v)){const d=String(v).slice(0,10);g=every==='year'?d.slice(0,4):every==='month'?d.slice(0,7):`${d.slice(0,4)} Q${Math.ceil(Number(d.slice(5,7))/3)}`;}}
      // Different currencies are never added together.
      const currency=cash?currencyOf(r):undefined,k=JSON.stringify([g,currency]);
      if(!groups.has(k))groups.set(k,{group:g,currency,rows:[]});groups.get(k)!.rows.push(r);
    }
    const work=(list:Row[],f:Field,how:string,base=false)=>{const n=list.filter(r=>!blank(r[f.key])).map(r=>base&&f.type==='currency'?toBase(r[f.key],r.currency,money):Number(r[f.key])).filter(Number.isFinite);if(!n.length)return null;const s=n.reduce((t,v)=>t+v,0);return round(how==='sum'?s:how==='average'?s/n.length:how==='smallest'?n.reduce((p,v)=>Math.min(p,v)):n.reduce((p,v)=>Math.max(p,v)));};
    const out=[...groups.values()].map(g=>({...(by?{group:g.group}:{}),...(g.currency?{currency:g.currency}:{}),records:g.rows.length,...Object.fromEntries(measures.map((m:any)=>[`${m.how}_${m.f.key}`,work(g.rows,m.f,m.how)]))})) as Row[];
    const first=measures[0]&&`${measures[0].how}_${measures[0].f.key}`;
    out.sort(every?(p,q)=>String(p.group).localeCompare(String(q.group)):(p,q)=>first?(Number(q[first])||0)-(Number(p[first])||0):q.records-p.records);
    const codes=[...new Set(found.map(currencyOf))],mixed=cash&&codes.length>1;
    return {register:MYLA_LABELS[def.id],matching:found.length,groups:out.length,results:out.slice(0,MAX_GROUPS),
      ...(cash&&hasCurrency(def)&&found.some(r=>!r.currency)?{note:`Records with no currency are counted as ${money.base}.`}:{}),
      ...(mixed?codes.every(c=>hasRate(c,money))?{converted_total:{currency:money.base,rate_source:'exchange rates in company settings',...Object.fromEntries(measures.filter((m:any)=>m.how==='sum'&&m.f.type==='currency').map((m:any)=>[`sum_${m.f.key}`,work(found,m.f,'sum',true)]))}}:{warning:'Some currencies have no exchange rate in settings, so there is no combined total.'}:{})};
  }
  async function jobCosts(x:any){
    if(!withJobCosts)bad('Job costs are not available to this person.');
    ['projects','arInvoices','payments'].filter(r=>allowed.includes(r)).forEach(r=>used.add(r));used.add('job-costs');
    const data=await loadJobProfitability(a,org),key=String(x.job||'').trim().toLowerCase(),def=RESOURCES.find(r=>r.id==='projects')!;
    const jobs=data.jobs.filter(j=>!key||[j.number,j.name,j.code].some(v=>String(v||'').toLowerCase().includes(key)));
    jobs.slice(0,MAX_ROWS).forEach(j=>note(def,{id:j.id,number:j.number,name:j.name}));
    const n=round;
    // A register this person cannot open is read as empty, so a figure that needs
    // it would look like zero. Say that it is unknown instead.
    const without=(...need:string[])=>need.filter(r=>!allowed.includes(r)),billing=without('arInvoices'),receipts=without('payments'),costs=without('budgets','purchaseOrders','apBills','expenses','timesheets','employees',...(resourceFullyEnabled(a.config,'workOrders')?['workOrders']:[]));
    const show=(missing:string[],v:number|null)=>missing.length?undefined:v==null?null:n(v),hidden=[...new Set([...billing,...receipts,...costs])];
    return {currency:data.base,matching:jobs.length,shown:Math.min(jobs.length,MAX_ROWS),meaning:{invoiced:'billed including VAT',still_owed:'invoiced minus the receipts matched to those invoices, so it can differ from invoiced minus received',forecast_margin:'revised contract value minus forecast final cost',provisional:'no approved budget, so the forecast is an estimate'},
      jobs:jobs.slice(0,MAX_ROWS).map(j=>({number:j.number,name:j.name,client:j.clientName,status:j.status,contract_value:n(j.contractValue),revised_contract:n(j.revisedContract),budget:show(without('budgets'),j.budget),actual_cost:show(costs,j.actualCost),committed:show(costs,j.committed),forecast_final_cost:show(costs,j.forecastAvailable?j.forecastFinalCost:null),invoiced:show(billing,j.billed),received:show(receipts,j.received),still_owed:show(billing,j.cashGap),forecast_margin:show(costs,j.forecastAvailable?j.forecastMargin:null),margin_percent:show(costs,j.forecastAvailable?j.marginPct:null),provisional:!costs.length&&j.marginProvisional||undefined,warnings:!hidden.length&&j.flags.length?j.flags:undefined})),
      ...(!key?{all_jobs:Object.fromEntries(([['contract_value',[],'contractValue'],['revised_contract',[],'revisedContract'],['actual_cost',costs,'actualCost'],['invoiced',billing,'billed'],['received',receipts,'received'],['still_owed',billing,'cashGap'],['forecast_margin',costs,'forecastMargin']] as const).map(([name,missing,k])=>[name,show([...missing],data.summary[k])]))}:{}),
      ...(!key&&!costs.length&&data.summary.provisionalJobs+data.summary.unknownCostJobs>0?{note:`The all-jobs forecast margin leaves out jobs (${data.summary.provisionalJobs+data.summary.unknownCostJobs}) that have no approved budget or no costs.`}:{}),
      ...(hidden.length?{limited:`This person cannot open ${hidden.map(r=>MYLA_LABELS[r].toLowerCase()).join(', ')}, so the figures that need them are left out.`}:{}),
      ...(data.currency.missingRates.length?{warning:`No exchange rate is set for ${data.currency.missingRates.join(', ')}, so those amounts are not converted.`}:{})};
  }
  /** Opens a kept file and asks what it says. The newest one wins when names repeat. */
  async function readDocument(x:any){
    const {def}=register('documents'),key=String(x.document||'').trim().toLowerCase(),question=String(x.question||'').trim().slice(0,1000);
    if(!key||!question)bad('Give the document and the question.');
    const all=(await rows('documents')).sort((p,q)=>String(q.createdAt||'').localeCompare(String(p.createdAt||'')));
    const r=all.find(d=>[d.number,title(def,d),d.fileName].some(v=>String(v||'').toLowerCase()===key));
    if(!r)return {matching:0,message:'No document has exactly this name or number. Look in the documents register with find_records.'};
    note(def,r);
    const sb=await supabase(),{data:files}=await sb.from('attachments').select('file_name,stored_name,mime').eq('organization_id',a.orgId).eq('record_id',r.id).eq('is_latest',true).limit(1);
    const {data}=files?.length?await sb.storage.from(storageBucket()).download(files[0].stored_name):{data:null};
    if(!data)return {document:title(def,r),message:'This document has no file that can be opened.'};
    try{return {document:title(def,r),number:r.number,says:await askDocs(a,[{name:files![0].file_name,mime:files![0].mime,bytes:new Uint8Array(await data.arrayBuffer())}],question,AbortSignal.timeout(60000))};}
    catch(e){return bad(e instanceof DocError?e.message:'The document could not be read just now.');}
  }
  /** Opens a review for the person. `said` is everything they typed in this chat:
   * a value that did not come from them is refused, wherever it was read. */
  async function change(x:any,said:string):Promise<MylaIntent>{
    if(!['create','update','delete'].includes(x.operation))bad('Choose create, update or delete.');
    const {def}=register(x.register);await actionGuard(a,def.id,x.operation);
    let target:Row|undefined;
    if(x.operation!=='create'){
      const key=String(x.record||'').trim().toLowerCase(),all=await rows(def.id),hits=all.filter(r=>String(r.number||'').toLowerCase()===key);
      const match=hits.length?hits:all.filter(r=>title(def,r).toLowerCase()===key);
      if(match.length!==1)bad('Find the exact record first, then give its reference number.');target=match[0];note(def,target);
    }
    const values:Record<string,unknown>={},heard=said.toLowerCase().replace(/\s+/g,' '),numbers=(said.match(/\d+(?:[ ,]\d{3})*(?:\.\d+)?/g)||[]).map(n=>Number(n.replace(/[ ,]/g,'')));
    if(x.operation!=='delete')for(const [k,v] of Object.entries((x.values&&typeof x.values==='object'?x.values:{}) as Row)){
      const f=conversationalFields(def,a.config).find(f=>f.key===k&&!WITHHELD.has(f.key))||bad(`"${k.slice(0,40)}" cannot be filled in from chat. Leave it out; the person can add it in the form.`);
      const known=['boolean','date','select'].includes(f.type)||(typeof v==='number'?numbers.includes(Math.abs(v)):heard.includes(String(v??'').toLowerCase().replace(/_/g,' ').replace(/\s+/g,' ').trim()));
      if(!known)bad(`The person did not state this value for "${k}". Ask them for it, or leave it out.`);
      const checked=validateFields({fields:[f]} as ResourceDef,{[k]:v});if(!checked.ok)bad(`That value is not valid for "${k}".`);
      values[k]=(checked as any).clean[k];
    }
    return {resource:def.id,operation:x.operation,request:'',hasDetails:Object.keys(values).length>0,values,...(target?{targetId:String(target.id)}:{})};
  }

  const label=(id:unknown)=>allowed.includes(String(id))?MYLA_LABELS[String(id)].toLowerCase():'records';
  return {
    scope,used,seen,withJobCosts,base:money.base,
    guide:()=>RESOURCES.filter(r=>allowed.includes(r.id)).map(r=>`${r.id} (${MYLA_LABELS[r.id]}): ${fieldsOf(r).filter(f=>!COMMON.includes(f)).map(f=>f.key+(f.type==='ref'?`>${f.ref}`:f.options&&f.options.length<=14?`=${f.options.join('|')}`:f.type==='text'||f.type==='textarea'?'':`:${f.type}`)).join(', ')}`).join('\n'),
    step:(name:string,x:any)=>name==='find_records'?`Searching ${label(x?.register)}`:name==='open_record'?`Opening ${label(x?.register)==='records'?'the record':`a record in ${label(x?.register)}`}`:name==='total_records'?`Calculating from ${label(x?.register)}`:name==='job_costs'?'Working out job costs':name==='read_document'?'Reading the document':'Preparing the change',
    run:(name:string,x:any):Promise<unknown>=>name==='find_records'?find(x):name==='open_record'?detail(x):name==='total_records'?totals(x):name==='job_costs'?jobCosts(x):name==='read_document'?readDocument(x):bad('There is no such tool.'),
    change,
  };
}

const filters={type:'array',maxItems:8,description:'All of these must be true.',items:{type:'object',properties:{field:{type:'string'},op:{type:'string',enum:OPS},value:{description:'Text, number, true/false, YYYY-MM-DD, or a list for is / is_not. For a linked record give its name.'}},required:['field','op']}};
const reg={type:'string',description:'Register id from the list.'},text={type:'string',description:'Words that must all appear in the record.'};
const tool=(name:string,description:string,properties:Record<string,unknown>,required:string[])=>({type:'function',function:{name,description,parameters:{type:'object',properties,required}}});
export const mylaToolDefinitions=(jobCosts:boolean,documents=false)=>[
  tool('find_records','List records that match. Returns how many match in total and the first few.',{register:reg,text,filters,fields:{type:'array',items:{type:'string'},description:'Fields to return. Leave out for the usual ones.'},sort_by:{type:'string'},descending:{type:'boolean'},limit:{type:'integer',description:'Up to 25. Default 10.'}},['register']),
  tool('open_record','Read every field and line of one record.',{register:reg,record:{type:'string',description:'Reference number, or the exact name.'}},['register','record']),
  tool('total_records','Count, add up, average or compare records exactly. Always use this for any total or count; never add up figures yourself.',{register:reg,text,filters,group_by:{type:'string',description:'Optional field to split the result by.'},period:{type:'string',enum:['month','quarter','year'],description:'Needed when group_by is a date.'},measures:{type:'array',maxItems:5,items:{type:'object',properties:{field:{type:'string'},calculate:{type:'string',enum:['sum','average','smallest','largest']}},required:['field','calculate']},description:'Leave out to count only.'}},['register']),
  ...(jobCosts?[tool('job_costs','Contract value, cost, invoiced, received, still owed and margin of each job. Use for profit, margin, cost or money owed by job.',{job:{type:'string',description:'Name or number of one job. Leave out for all.'}},[])]:[]),
  ...(documents?[tool('read_document','Read a file kept in the documents register and answer a question about what it says, such as a contract, BOQ or supplier quotation. Slow, so use it only when the answer is inside the file.',{document:{type:'string',description:'Its reference number or exact file name.'},question:{type:'string'}},['document','question'])]:[]),
  tool('request_change','Open a review so the person can approve adding, changing or deleting one record. It changes nothing by itself. Only use it when the person asks for a change.',{operation:{type:'string',enum:['create','update','delete']},register:reg,record:{type:'string',description:'Reference number. Needed for update and delete.'},values:{type:'object',description:'Field ids and the new values, exactly as the person stated them.'}},['operation','register']),
];
