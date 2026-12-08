export const COMPANY_ADMIN_ROLES = ['OWNER', 'ADMIN'] as const;
export function canManageCompany(role: unknown): boolean {
  return role === 'OWNER' || role === 'ADMIN';
}
export type CompanyAction = 'deactivate' | 'reactivate' | 'delete';
export function validateCompanyAction(body: unknown, slug: string): {action: CompanyAction} | {error: string} {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {error:'Choose a company action.'};
  const value = body as Record<string, unknown>;
  if (Object.keys(value).some(key => !['action','confirmation'].includes(key))) return {error:'Unexpected company-action field.'};
  if (!['deactivate','reactivate','delete'].includes(String(value.action))) return {error:'Choose a valid company action.'};
  if (value.confirmation !== slug) return {error:'Type the exact company identifier to confirm.'};
  return {action: value.action as CompanyAction};
}
