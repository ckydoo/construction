import {RESOURCES} from './resources';
import {visibleColumns,visibleFields,type ConfigLike} from './module-visibility';
/** Deterministic excerpts only. No generated narrative, derived totals, raw
 * references, hidden fields or arbitrary JSON. Record link is the source. */
export function mylaRecordFacts(resource:string,row:Record<string,unknown>,config:ConfigLike){
 const def=RESOURCES.find(r=>r.id===resource);if(!def)return [];
 const columns=visibleColumns(def,config);
 return visibleFields(def,config).filter(f=>columns.includes(f.key)&&!['number',def.titleKey,'status'].includes(f.key)&&!['ref','items','tags'].includes(f.type)).slice(0,6).map(f=>{
  const v=row[f.key];
  const value=v==null||v===''?'Not recorded':typeof v==='boolean'?(v?'Yes':'No'):typeof v==='string'||typeof v==='number'?String(v).slice(0,240):'Open record for details';
  const suffix=f.type==='currency'?(typeof row.currency==='string'?` (${row.currency})`:' (currency not recorded)'):'';
  return {label:f.label+suffix,value};
 });
}
