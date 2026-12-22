import {NextResponse} from 'next/server';
import {apiAuth} from '@/lib/auth';
import {billingGuard} from '@/lib/guard';
import {listChats} from '@/lib/myla-chats';
const headers={'Cache-Control':'no-store'};
export async function GET(_req:Request,{params}:{params:Promise<{org:string}>}){
  const a=await apiAuth((await params).org);if(!a)return NextResponse.json({error:'Unauthorized'},{status:401});
  const billing=billingGuard(a);if(billing)return billing;
  try{return NextResponse.json({chats:await listChats(a)},{headers});}
  catch{return NextResponse.json({error:'Chat history is unavailable.'},{status:503});}
}
