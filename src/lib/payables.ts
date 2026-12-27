import {toBase,type CurrencyConfig} from './currency';
/** Bills become payables only after issue. Orders/receipts are not liabilities here. */
export const recognisedBill=(row:Record<string,any>)=>['ISSUED','PARTIALLY_PAID','PAID','OVERDUE'].includes(String(row.status||'').toUpperCase());
/** Money held back on a subcontractor's bill. A bill that pays it back later is below zero, so the two add up to nothing. */
export const billRetention=(row:Record<string,any>)=>Array.isArray(row.items)?Math.round(-row.items.reduce((t:number,l:any)=>t+(l?.source==='retention'?Number(l.total)||0:0),0)*100)/100:0;
/** What the bill costs the job: the work itself, including what is held back until later. */
export const billCost=(row:Record<string,any>)=>Math.round(((Number(row.total)||0)+billRetention(row))*100)/100;
export function billOutstanding(row:Record<string,any>):number{
 if(!recognisedBill(row)||String(row.status).toUpperCase()==='PAID')return 0;
 return Math.round(Math.max(0,(Number(row.total)||0)-(Number(row.amountPaid)||0))*100)/100;
}
export function payableSummary(rows:Record<string,any>[],cfg:CurrencyConfig){
 return {outstanding:rows.reduce((n,r)=>n+toBase(billOutstanding(r),r.currency||cfg.base,cfg),0),draftTotal:rows.filter(r=>r.status==='DRAFT').reduce((n,r)=>n+toBase(r.total,r.currency||cfg.base,cfg),0)};
}
