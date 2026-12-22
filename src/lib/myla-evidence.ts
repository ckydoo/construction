import {RESOURCES,type Field} from './resources';
import {visibleColumns,visibleFields,type ConfigLike} from './module-visibility';
import {date,money} from './format';
/** The money column that sums up a record. Anything else, such as a credit
 * limit, would be misread without its label, so it is left to the record. */
const AMOUNTS=['total','amount','contractValue','bidValue','value','cost','netPay','netCertified','salePrice','estimatedValue'];
function shown(resource:string,config:ConfigLike):Field[]{
 const def=RESOURCES.find(r=>r.id===resource);if(!def)return [];
 const columns=visibleColumns(def,config);
 return visibleFields(def,config).filter(f=>columns.includes(f.key)&&!['number',def.titleKey,'status'].includes(f.key))
  .sort((a,b)=>columns.indexOf(a.key)-columns.indexOf(b.key));
}
/** The linked client, job or supplier shown beside a record, if it has one. */
export function mylaLinkedField(resource:string,config:ConfigLike){
 const f=shown(resource,config).find(f=>f.type==='ref'&&!!f.ref);
 return f?{key:f.key,resource:f.ref!}:null;
}
/** Stored values only, from columns this person already sees in the list. No
 * totals are worked out, and an amount with no recorded currency is left out. */
export function mylaRecordSummary(resource:string,row:Record<string,unknown>,config:ConfigLike){
 const fields=shown(resource,config);
 const day=fields.find(f=>f.type==='date'&&typeof row[f.key]==='string'&&row[f.key]!=='');
 const sum=AMOUNTS.map(k=>fields.find(f=>f.key===k&&f.type==='currency')).find(Boolean);
 const value=sum?row[sum.key]:null;
 const prefix=day&&['dueDate','plannedEnd'].includes(day.key)?'Due ':day?.key==='expiryDate'?'Expires ':'';
 return {
  when:day?`${prefix}${date(row[day.key])}`:'',
  amount:value!=null&&value!==''&&Number.isFinite(Number(value))&&typeof row.currency==='string'&&row.currency?money(value,row.currency):'',
 };
}
