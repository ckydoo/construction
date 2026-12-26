/* The staff record behind a login. A job belongs to whoever manages it, and the
 * database only lets staff add a job they will manage, so their own record is
 * filled in for them. It is looked up, never taken from the request. */
import { randomUUID } from 'node:crypto';
import { canCreate, isFullAccess } from './catalog';
import { dbError, hasServiceKey, supabase, supabaseAdmin } from './supabase';

/** Null for owners and admins, who may name any manager or none. */
export async function jobManagerRule(orgId: string): Promise<{ allowed: boolean; employeeId: string | null } | null> {
  const sb = await supabase();
  const [role, employee] = await Promise.all([sb.rpc('app_role', { p_org: orgId }), sb.rpc('app_employee', { p_org: orgId })]);
  if (role.error) dbError(role.error);
  if (isFullAccess(String(role.data))) return null;
  return { allowed: canCreate(String(role.data), 'projects'), employeeId: employee.data ? String(employee.data) : null };
}

/** Someone invited without a job has no staff record yet. This makes one in their own name and links only their own login. */
export async function linkOwnStaffRecord(orgId: string, userId: string | undefined, name: string): Promise<string | null> {
  if (!userId || !hasServiceKey()) return null;
  const { data: number, error } = await (await supabase()).rpc('app_next_number', { p_org: orgId, p_resource: 'employees', p_prefix: 'EMP' });
  if (error) dbError(error);
  const admin = supabaseAdmin(), id = randomUUID();
  const made = await admin.from('records').insert({ id, organization_id: orgId, resource: 'employees', number, title: name, status: 'ACTIVE', data: { name, number, status: 'ACTIVE', projectId: null }, created_by_id: userId });
  if (made.error) { console.error('Staff record not created', made.error.message); return null; }
  const linked = await admin.from('memberships').update({ staff_employee_id: id }).eq('organization_id', orgId).eq('user_id', userId).is('staff_employee_id', null).select('id');
  if (linked.data?.length) return id;
  await admin.from('records').delete().eq('id', id).eq('organization_id', orgId);
  return null;
}
