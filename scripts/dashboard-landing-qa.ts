import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as entitlement from '../src/lib/ai-entitlement';
function load(path:string,mocks:Record<string,any>,extra:any={}){const exports:any={};vm.runInNewContext(ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:(id:string)=>{assert.ok(id in mocks,id);return mocks[id];},URL,console:{error:()=>{}},...extra});return exports;}
const next={next:()=>({status:200,cookies:{getAll:()=>[],set:()=>{}}}),json:(data:any,options:any)=>({status:options?.status||200,data,cookies:{getAll:()=>[],set:()=>{}}}),redirect:(url:URL)=>({status:307,url:String(url),cookies:{getAll:()=>[],set:()=>{}}})};
async function main(){
 let subscription='trial_required',inactive=false;
 const client={from:(table:string)=>{const q:any={select:()=>q,eq:()=>q,is:()=>q,maybeSingle:async()=>({data:table==='organizations'?{id:'org-id'}:table==='memberships'?{role:'OWNER'}:table==='company_lifecycle'?(inactive?{state:'deactivated'}:null):table==='billing_subscriptions'?{status:subscription}:{maintenance_mode:false}})};return q;}};
 const middleware=load('src/middleware.ts',{'next/server':{NextResponse:next},'@/lib/ai-entitlement':entitlement,'@/lib/bearer-auth':{bearerCredential:()=>({present:false})},'@supabase/ssr':{createServerClient:()=>({auth:{getUser:async()=>({data:{user:{id:'user'}}})}})},'@supabase/supabase-js':{createClient:()=>client}},{process:{env:{NEXT_PUBLIC_SUPABASE_URL:'https://db.test',NEXT_PUBLIC_SUPABASE_ANON_KEY:'test',SUPABASE_SERVICE_ROLE_KEY:'test',BILLING_ENABLED:'true',PAYNOW_INTEGRATION_ID:'test',PAYNOW_INTEGRATION_KEY:'test'}}}).middleware;
 const request=(path:string,method='GET')=>({nextUrl:new URL('https://app.test'+path),url:'https://app.test'+path,method,headers:new Headers(),cookies:{getAll:()=>[],set:()=>{}}});
 for(const status of ['trial_required','locked','cancelled','trialing','active']){subscription=status;assert.equal((await middleware(request('/company-a/dashboard'))).status,200);}
 subscription='trial_required';assert.equal((await middleware(request('/api/company-a/overview'))).status,402);assert.equal((await middleware(request('/api/company-a/records/clients','POST'))).status,402);assert.equal((await middleware(request('/company-a/m/clients'))).status,307);
 subscription='trialing';assert.equal((await middleware(request('/api/company-a/overview'))).status,200);assert.equal((await middleware(request('/api/company-a/ai/ask','POST'))).status,402);
 inactive=true;assert.equal((await middleware(request('/company-a/dashboard'))).url,'https://app.test/company/company-a');
 let trialFailure=false;
 const onboarding=load('src/app/api/onboarding/route.ts',{'next/server':{NextResponse:next},'@/lib/auth':{apiAuth:async()=>({orgId:'org-id',orgSlug:'company-a',email:'a@example.test',role:'OWNER'})},'@/lib/supabase':{supabase:async()=>({from:()=>({update:()=>({eq:async()=>({error:null})})})})},'@/lib/catalog':{resolveWorkspace:()=>({modules:[]}),isOfferedModule:()=>true,COMPANY_TYPES:[{id:'BUILDER'}],COMPANY_SIZES:[{id:'SMALL'}],isWorkspaceSetup:()=>true},'@/lib/billing-plans':{isPlanId:()=>true,PLAN_MAP:{}},'@/lib/guard':{capabilityGuard:()=>null},'@/lib/seed-service':{seedDemo:async()=>{}},'@/lib/records':{notify:async()=>{}},'@/lib/billing':{getSubscription:async()=>({status:'trial_required',plan_id:'STARTER'})},'@/lib/billing-lifecycle':{startNoCardTrial:async()=>{if(trialFailure)throw new Error('unavailable');}},'@/lib/platform-public':{getPlatformPublic:async()=>({demo:false})}}).POST;
 for(const fail of [false,true]){trialFailure=fail;const result=await onboarding({json:async()=>({name:'Company A',companyType:'BUILDER',size:'SMALL'})});assert.equal(result.status,200);assert.equal(result.data.next,'/company-a/dashboard');}
 const settings=readFileSync('src/app/[org]/settings/page.tsx','utf8');assert.ok(settings.includes("{id:'system',label:'Plan & audit'},{id:'company',label:'Company controls'}"));assert.ok(settings.includes("TABS.filter(t=>t.id!=='users'&&(t.id!=='company'||companyAdmin))"));assert.ok(settings.includes("tab==='company'&&companyAdmin&&<CompanyControls org={org} embedded"));assert.ok(!settings.includes('Manage company data and access</a>'));
 const dashboard=readFileSync('src/app/[org]/dashboard/page.tsx','utf8');assert.ok(dashboard.includes('enabled:dashboardDataAllowed'));assert.ok(dashboard.includes('if(!dashboardDataAllowed)return'));
 assert.ok(readFileSync('src/components/OnboardingWizard.tsx','utf8').includes('r.next || `/${r.slug}/dashboard`'));
 console.log('PASS actual mocked middleware and onboarding: dashboard landing, trial-start failure, billing/API/AI restrictions, inactive-company redirect; Settings tab and dashboard access wiring.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
