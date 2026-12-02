/** Read every page in deterministic ID order. Never disguise a read failure as an empty result. */
export async function readAllPages(query:()=>any):Promise<any[]>{
 const rows:any[]=[];
 for(let start=0;;start+=500){
  const {data,error}=await query().order('id',{ascending:true}).range(start,start+499);
  if(error)throw error;
  rows.push(...(data||[]));
  if((data||[]).length<500)return rows;
 }
}
/** Preserve explicit route error responses while still reading every page. */
export async function readAllPagesResult(query:()=>any):Promise<{data:any[];error:unknown}>{
 try{return {data:await readAllPages(query),error:null};}catch(error){return {data:[],error};}
}
