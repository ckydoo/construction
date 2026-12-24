/* Whether the caller may open a file: the same rules for downloading it and for
 * letting Myla read it. */
import { NextResponse } from 'next/server';
import { supabase } from './supabase';
import { readGuard } from './guard';
import { buildScope, visibleResources, allowedRecordIds } from './access';
import { resolveFolderKey } from './folders';

export async function visibleAttachment(a: any, id: string) {
  const sb = await supabase();
  const { data: att } = await sb.from('attachments').select('*')
    .eq('id', id).eq('organization_id', a.orgId).maybeSingle();
  if (!att) return { error: NextResponse.json({ error: 'File not found' }, { status: 404 }) };
  const g = readGuard(a.config, a.role, att.resource);
  if (g) return { error: g };
  const scope = await buildScope(a);
  if (scope.kind) {
    const ids = await allowedRecordIds(scope, a.orgId, visibleResources(a));
    if (!ids.has(att.record_id)) return { error: NextResponse.json({ error: 'File not found' }, { status: 404 }) };
    if (att.folder_key && !(await resolveFolderKey(a, scope, String(att.folder_key)))) {
      return { error: NextResponse.json({ error: 'File not found' }, { status: 404 }) };
    }
  }
  return { att };
}
