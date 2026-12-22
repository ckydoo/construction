'use client';
import {Card} from './ui';
export type Problem={message:string;code?:string};
/** The shared allowance restarts at midnight UTC; show that in local time. */
function restart(){
  const now=new Date();
  return new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+1)).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
}
export default function MylaProblem({problem,children,searches=false}:{problem:Problem;children?:React.ReactNode;searches?:boolean}){
  const limit=problem.code==='MYLA_LIMIT';
  return <Card className="space-y-2 p-4 sm:p-5"><div role="alert" className="space-y-1.5">
    <h2 className="text-lg font-semibold leading-snug text-ink-900 dark:text-white">{limit?'Daily AI request limit reached':'Request not completed'}</h2>
    <p className="text-[15px]">{limit?`The limit is shared across your company and resets at ${restart()}.${searches?' Suggested searches remain available.':''}`:problem.message}</p>
  </div>{children&&<div className="flex flex-wrap gap-2.5 pt-2">{children}</div>}</Card>;
}
export const problemFrom=(e:unknown,late:string):Problem=>e instanceof Error&&e.name!=='TimeoutError'?{message:e.message,code:(e as Error&{code?:string}).code}:{message:late};
/** Posts to Myla. A failure carries the server's own wording and its code. */
export async function askServer(url:string,body:unknown,ms:number,stop?:AbortSignal){
  const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:stop?AbortSignal.any([stop,AbortSignal.timeout(ms)]):AbortSignal.timeout(ms)});
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data)throw Object.assign(new Error(data?.error||'Myla is unavailable. Try again shortly.'),{code:data?.code,status:response.status,errors:data?.errors});
  return data;
}
