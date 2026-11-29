import {toBase,type CurrencyConfig} from './currency';
/** Bills become payables only after issue. Orders/receipts are not liabilities here. */
export const recognisedBill=(row:Record<string,any>)=>['ISSUED','PARTIALLY_PAID','PAID','OVERDUE'].includes(String(row.status||'').toUpperCase());
export function billOutstanding(row:Record<string,any>):number{
 if(!recognisedBill(row)||String(row.status).toUpperCase()==='PAID')return 0;
 return Math.round(Math.max(0,(Number(row.total)||0)-(Number(row.amountPaid)||0))*100)/100;
}
export function payableSummary(rows:Record<string,any>[],cfg:CurrencyConfig){
 return {outstanding:rows.reduce((n,r)=>n+toBase(billOutstanding(r),r.currency||cfg.base,cfg),0),draftTotal:rows.filter(r=>r.status==='DRAFT').reduce((n,r)=>n+toBase(r.total,r.currency||cfg.base,cfg),0)};
}
