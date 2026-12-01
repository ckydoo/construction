import type {SupabaseClient} from '@supabase/supabase-js';

// Explicit business-data allowlist. Never export platform configuration,
// authentication secrets, invitation tokens or payment-provider credentials.
export const COMPANY_EXPORT_TABLES = [
 ['records','id'],['comments','id'],['attachments','id'],['document_folders','id'],
 ['quote_templates','id'],['audit_logs','id'],['memberships','id'],['sequences','resource'],['wallets','id'],['wallet_transactions','id'],
 ['support_tickets','id'],['support_ticket_comments','id'],
 ['receipt_allocation_batches','id'],['receipt_allocation_lines','id'],
 ['receipt_creation_requests','request_id'],['receipt_reversal_requests','request_id'],
 ['receipt_invoice_baselines','invoice_id'],
] as const;
export async function* companyRows(admin: SupabaseClient, orgId: string) {
 for(const [table,key] of COMPANY_EXPORT_TABLES){
  let after: string|undefined;
  while(true){
   let query=admin.from(table).select('*').eq('organization_id',orgId).order(key).limit(250);
   if(after)query=query.gt(key,after);
   const {data,error}=await query;
   if(error)throw new Error(`Could not export ${table}. No complete export was produced.`);
   for(const row of data||[])yield {type:'record',table,data:row};
   if(!data?.length||data.length<250)break;
   after=String(data[data.length-1][key]);
  }
 }
}
export async function* companyFiles(admin: SupabaseClient,bucket: string,orgId: string):AsyncGenerator<string>{
 const root=`${orgId}/`;
 const directories=[orgId];
 while(directories.length){
  const directory=directories.pop()!;
  for(let offset=0;;offset+=100){
   const {data,error}=await admin.storage.from(bucket).list(directory,{limit:100,offset,sortBy:{column:'name',order:'asc'}});
   if(error)throw new Error('Could not list company files. Retry without deleting any database rows.');
   for(const entry of data||[]){
    const path=`${directory}/${entry.name}`;
    if(!path.startsWith(root)||entry.name.includes('/')||entry.name==='..')throw new Error('Invalid company file path.');
    if(entry.id)yield path;else directories.push(path);
   }
   if(!data||data.length<100)break;
  }
 }
}
