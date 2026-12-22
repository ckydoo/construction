import {NextResponse} from 'next/server';
import {apiAuth,type AuthCtx} from '@/lib/auth';
import {billingGuard} from '@/lib/guard';
import {CHAT_ID,deleteChat,openChat,renameChat} from '@/lib/myla-chats';
type Ctx={params:Promise<{org:string;id:string}>};
const fail=(error:string,status:number)=>NextResponse.json({error},{status});
async function handle({params}:Ctx,run:(a:AuthCtx,org:string,id:string)=>Promise<unknown>){
  const {org,id}=await params;const a=await apiAuth(org);if(!a)return fail('Unauthorized',401);
  const billing=billingGuard(a);if(billing)return billing;
  if(!CHAT_ID.test(id))return fail('This chat is not available.',404);
  try{const result=await run(a,org,id);return result?NextResponse.json(result,{headers:{'Cache-Control':'no-store'}}):fail('This chat is not available.',404);}
  catch{return fail('Chat history is unavailable.',503);}
}
export const GET=(_req:Request,ctx:Ctx)=>handle(ctx,(a,org,id)=>openChat(a,org,id));
export const DELETE=(_req:Request,ctx:Ctx)=>handle(ctx,async(a,_org,id)=>await deleteChat(a,id)&&{ok:true});
export async function PATCH(req:Request,ctx:Ctx){
  const raw=await req.text();let title='';
  try{const b=raw.length<=1000?JSON.parse(raw):null;if(typeof b?.title==='string')title=b.title.replace(/\s+/g,' ').trim();}catch{/* handled below */}
  if(!title||title.length>120)return fail('Enter a name of up to 120 characters.',400);
  return handle(ctx,async(a,_org,id)=>await renameChat(a,id,title)&&{title});
}
