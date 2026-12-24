/* The link a client uses to approve one variation without an account. It is
 * signed, and it stops working as soon as the work or the price changes. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { appBaseUrl } from './email';
import { normaliseLines } from './financial';

export function variationSignature(orgId: string, row: Record<string, any>, secret = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || ''): string {
  if (!secret.trim()) throw new Error('Approval links need the server key.');
  const terms = JSON.stringify([row.name || '', Number(row.amount) || 0, Number(row.timeExtension) || 0, normaliseLines(row.items).map(l => [l.description, l.qty, l.unit || '', l.total])]);
  return createHmac('sha256', secret.trim()).update(`variation-approval:${orgId}:${row.id}:${terms}`).digest('base64url');
}
export function validVariationSignature(orgId: string, row: Record<string, any>, given: string): boolean {
  const a = Buffer.from(variationSignature(orgId, row)), b = Buffer.from(String(given || ''));
  return a.length === b.length && timingSafeEqual(a, b);
}
export const variationLink = (orgId: string, row: Record<string, any>) => `${appBaseUrl()}/variation-approval/${row.id}?k=${variationSignature(orgId, row)}`;
