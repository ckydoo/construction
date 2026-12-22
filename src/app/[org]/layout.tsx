import { cookies } from 'next/headers';
import { requireOrg } from '@/lib/auth';
import { APPEARANCE_SCRIPT, SIDEBAR_COOKIE } from '@/lib/appearance';
import AppShell from '@/components/AppShell';
export default async function OrgLayout({children,params}:{children:React.ReactNode;params:Promise<{org:string}>}){
  const { org } = await params;
  const a = await requireOrg(org);
  // Read here so a collapsed sidebar is already collapsed when the page appears.
  const collapsed = (await cookies()).get(SIDEBAR_COOKIE)?.value === 'collapsed';
  return <><script dangerouslySetInnerHTML={{__html:APPEARANCE_SCRIPT}}/><AppShell orgSlug={org} userName={a.name} userEmail={a.email} role={a.role} startCollapsed={collapsed}>{children}</AppShell></>;
}
