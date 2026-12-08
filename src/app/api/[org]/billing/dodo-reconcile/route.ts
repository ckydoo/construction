import {NextResponse} from 'next/server';
import {billingAdmin,billingMutationError} from '@/lib/billing-api';
import {dodoLiveConfig} from '@/lib/dodo-live-config';
import {createDodoReader} from '@/lib/dodo-provider';
import {reconcileDodoGuard} from '@/lib/dodo-guard-reconciliation';
import {supabaseAdmin} from '@/lib/supabase';

export const runtime='nodejs';export const dynamic='force-dynamic';
type Ctx={params:Promise<{org:string}>};
/** Reconcile an already terminal mandate only. Does not cancel a subscription,
 * refund a payment, create a checkout or expose provider credentials. */
export async function POST(req:Request,{params}:Ctx){
 const {org}=await params;const {a,error}=await billingAdmin(org);if(error)return error;
 const blocked=billingMutationError();if(blocked)return blocked;
 const cfg=dodoLiveConfig();if(!cfg.ready || process.env.DODO_GUARD_RECONCILIATION_ENABLED!=='true')
   return NextResponse.json({error:'Dodo reconciliation is unavailable.'},{status:503});
 if(req.headers.get('origin')!==new URL(req.url).origin || !(req.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))
   return NextResponse.json({error:'Invalid request origin.'},{status:403});
 try{
  const db=supabaseAdmin();
  const {data:guard,error:gerr}=await db.from('billing_checkout_guards').select('id')
    .eq('organization_id',a.orgId).eq('gateway','dodo').in('state',['open','unknown']).maybeSingle();
  if(gerr || !guard)return NextResponse.json({error:'No Dodo checkout is available to reconcile.'},{status:409});
  const {data:attempt,error:aerr}=await db.from('dodo_checkout_attempts').select('id,product_id,subscription_id,checkout_guard_id')
    .eq('organization_id',a.orgId).eq('environment','live').eq('checkout_guard_id',guard.id).maybeSingle();
  if(aerr || !attempt?.subscription_id)return NextResponse.json({error:'The Dodo checkout needs manual review.'},{status:409});
  const result=await reconcileDodoGuard({id:attempt.id,organizationId:a.orgId,guardId:guard.id,productId:attempt.product_id,subscriptionId:attempt.subscription_id},
    createDodoReader({environment:'live',apiKey:cfg.apiKey}),{resolve:async p=>{
      const {data,error}=await db.rpc('resolve_verified_dodo_guard',{p_org:p.organizationId,p_guard:p.guardId,p_attempt:p.attemptId,
        p_subscription:p.subscriptionId,p_status:p.status,p_successful_payments:p.successfulPayments});
      if(error || (data!=='resolved' && data!=='duplicate'))throw Error('Dodo reconciliation failed');
      return data;
    }});
  return NextResponse.json({ok:true,result,message:'The ended Dodo subscription has been reconciled.'});
 }catch{return NextResponse.json({error:'The Dodo subscription or its payments need further review before switching.'},{status:409});}
}
