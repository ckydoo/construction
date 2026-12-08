import {NextResponse} from 'next/server';
import {supabase,supabaseAdmin} from '@/lib/supabase';
import {validateCompanyAction} from '@/lib/company-controls-policy';
import {companyFiles,companyRows,COMPANY_EXPORT_TABLES} from '@/lib/company-data';
import {storageBucket} from '@/lib/files';
export const runtime='nodejs';
export const maxDuration=300;
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
function rpcError(error:any){
 if(error.code==='42501')return json({error:'Only an Owner or Admin of this company can perform this action.'},403);
 if(error.code==='22023'||error.code==='55000')return json({error:error.message},409);
 return json({error:'The company operation could not complete. Your company has not been reported as deleted. Check its status and retry, or contact support.',code:'COMPANY_OPERATION_FAILED'},503);
}
async function authorize(org:string){
 const sb=await supabase();
 const {data:user,error}=await sb.auth.getUser();
 if(error||!user.user)return {error:json({error:'Sign in to continue.'},401)};
 const {data:company,error:denied}=await sb.rpc('company_control',{p_slug:org,p_action:'status'});
 if(denied)return {error:rpcError(denied)};
 return {sb,user:user.user,company};
}
export async function GET(req:Request,{params}:{params:Promise<{org:string}>}){
 const {org}=await params;
 try{
  const a=await authorize(org);if(a.error)return a.error;
  if(new URL(req.url).searchParams.get('export')!=='1')return json(a.company);
  if(a.company.state!=='deactivated')return json({error:'Deactivate the company before exporting so normal business writes are paused.'},409);
  const admin=supabaseAdmin();const bucket=storageBucket();
  const encoder=new TextEncoder();
  const generate=async function*(){
   const expectedFiles=new Set<string>();
   try{
    yield ({type:'manifest',format:'myla-company-export-v1',company:a.company,createdAt:new Date().toISOString(),tables:COMPANY_EXPORT_TABLES.map(([table])=>table),fileEncoding:'base64',excludes:['Authentication accounts and credentials','Invitation tokens','Payment-provider credentials and platform configuration','Separate platform.tenants data']});
    const {data:organization,error}=await admin.from('organizations').select('*').eq('id',a.company.id).single();if(error)throw error;
    yield ({type:'record',table:'organizations',data:organization});
    for await(const row of companyRows(admin,a.company.id)){
     if(row.table==='attachments')expectedFiles.add(String(row.data.stored_name));
     yield row;
    }
    let files=0;
    for await(const path of companyFiles(admin,bucket,a.company.id)){
     if(req.signal.aborted)throw new Error('Export interrupted.');
     const {data,error}=await admin.storage.from(bucket).download(path);
     if(error||!data)throw new Error('An uploaded file could not be downloaded.');
     yield ({type:'file',path,mime:data.type,base64:Buffer.from(await data.arrayBuffer()).toString('base64')});expectedFiles.delete(path);files++;
    }
    if(expectedFiles.size)throw new Error('Referenced company files are missing.');
    // Re-check authority/state before marking the download complete.
    const {data:current,error:check}=await a.sb!.rpc('company_control',{p_slug:org,p_action:'status'});
    if(check||current?.state!=='deactivated'||current?.revision!==a.company.revision)throw new Error('Company state changed during export; retry.');
    yield ({type:'complete',files});
   }catch{yield ({type:'error',error:'Export incomplete. Do not use it as a backup. Retry or contact support.'});}
   };
  const iterator=generate();
  const stream=new ReadableStream({
   async pull(controller){try{const next=await iterator.next();if(next.done)controller.close();else controller.enqueue(encoder.encode(JSON.stringify(next.value)+'\n'));}catch(error){controller.error(error);}},
   async cancel(){await iterator.return(undefined);},
  });
  return new Response(stream,{headers:{'Content-Type':'application/x-ndjson','Cache-Control':'no-store','Content-Disposition':`attachment; filename="company-export.ndjson"`,'X-Content-Type-Options':'nosniff'}});
 }catch{return json({error:'Company controls are temporarily unavailable.'},503);}
}
export async function POST(req:Request,{params}:{params:Promise<{org:string}>}){
 const {org}=await params;
 // Cookie requests must be same-origin. Native bearer clients are authenticated
 // by the Supabase client independently; user IDs are never accepted in payloads.
 if(!req.headers.get('authorization')&&req.headers.get('origin')!==new URL(req.url).origin)return json({error:'Use the company controls from this site.'},403);
 let body:unknown;try{body=await req.json();}catch{return json({error:'Expected JSON.'},400);}
 const parsed=validateCompanyAction(body,org);if('error' in parsed)return json(parsed,422);
 try{
  const a=await authorize(org);if(a.error)return a.error;
  if(a.user!.app_metadata?.temporary_password===true)return json({error:'Change your temporary password first.'},403);
  const {data:company,error}=await a.sb!.rpc('company_control',{p_slug:org,p_action:parsed.action,p_confirmation:org});
  if(error)return rpcError(error);
  if(parsed.action!=='delete')return json(company);
  const admin=supabaseAdmin();const bucket=storageBucket();
  // Remove one bounded batch per request. Restart listing from the beginning
  // after each deletion so offset pagination never skips remaining objects.
  const batch:string[]=[];
  for await(const path of companyFiles(admin,bucket,company.id)){batch.push(path);if(batch.length===100)break;}
  if(batch.length){
   const {error:storageError}=await admin.storage.from(bucket).remove(batch);
   if(storageError)return json({error:'File cleanup failed. The company remains locked for deletion. Retry deletion; database records have not been removed.',retryable:true},503);
   return json({state:'deleting',pending:true,removedFiles:batch.length});
  }
  const {data:done,error:failed}=await a.sb!.rpc('company_control',{p_slug:org,p_action:'finish_delete',p_confirmation:org});
  if(failed)return rpcError(failed);
  return json(done);
 }catch{return json({error:'Operation interrupted. Check company status before retrying. No success has been assumed.'},503);}
}
