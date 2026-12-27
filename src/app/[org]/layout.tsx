import { cookies } from 'next/headers';
import { requireOrg } from '@/lib/auth';
import { APPEARANCE_SCRIPT, SIDEBAR_COOKIE } from '@/lib/appearance';
import { earlyRequestsScript, type StartAccess } from '@/lib/early-requests';
import AppShell from '@/components/AppShell';
import StartAccessProvider from '@/components/StartAccess';
export default async function OrgLayout({children,params}:{children:React.ReactNode;params:Promise<{org:string}>}){
  const { org } = await params;
  const a = await requireOrg(org);
  // Read here so a collapsed sidebar is already collapsed when the page appears.
  const collapsed = (await cookies()).get(SIDEBAR_COOKIE)?.value === 'collapsed';
  const access: StartAccess = { role: a.role, config: { modules: a.config.modules, resources: a.config.resources }, allowed: a.billing?.access !== false };
  return <><script dangerouslySetInnerHTML={{__html:APPEARANCE_SCRIPT}}/><script dangerouslySetInnerHTML={{__html:earlyRequestsScript(org,access)}}/><StartAccessProvider value={access}><AppShell orgSlug={org} userName={a.name} userEmail={a.email} role={a.role} startCollapsed={collapsed}>{children}</AppShell></StartAccessProvider></>;
}
