/* Keeps the files people give Myla in the document library. Files go straight
 * from the device to Storage, because a page on the web server may only receive
 * about 4 MB at a time and a scanned BOQ is often larger. */
import { randomUUID } from 'node:crypto';
import type { AuthCtx } from './auth';
import { supabase, supabaseAdmin } from './supabase';
import { createRecord, getRecord, logActivity, updateRecord } from './records';
import { getResource } from './resources';
import { buildScope } from './access';
import { canCapability, canRead, canWrite, isExternal } from './catalog';
import { resourceFullyEnabled } from './module-visibility';
import { UNFILED, bucketKey } from './document-folders';
import { revisionLabel, safeFileName, storageBucket, storagePath } from './files';

export const canKeepDocs = (a: Pick<AuthCtx, 'role' | 'config'>) => !isExternal(a.role) && resourceFullyEnabled(a.config, 'documents') && canRead(a.role, 'documents') && canWrite(a.role, 'documents') && canCapability(a.role, 'files.upload') && canCapability(a.role, 'records.create');
export type StartedFile = { id: string; recordId: string; name: string; url: string };

/** Adds each file to the document register and says where to send its contents. A
 * new file is a draft, which client and subcontractor logins never see. */
export async function startDocs(a: AuthCtx, files: { name: string; size: number; type: string }[], projectId: string): Promise<{ files: StartedFile[] } | { error: string; status: number }> {
  const def = getResource('documents')!, scope = await buildScope(a), sb = await supabase();
  if (projectId && !(await getRecord(a.orgId, 'projects', projectId, scope))) return { error: 'Choose a job you can open.', status: 403 };
  const out: StartedFile[] = [];
  for (const f of files) {
    const name = safeFileName(f.name);
    const made = await createRecord(a.orgId, a.userId, a.name, def, { name, projectId: projectId || undefined, type: 'Other', fileName: name, revision: 'A', issuedDate: new Date().toISOString().slice(0, 10), status: 'DRAFT', notes: 'Added through Myla Assistant.' }, a.config.limits);
    if (!made.ok) { await discardDocs(a, out.map(x => x.id)); return { error: 'The file could not be added to Documents.', status: made.status || 400 }; }
    const recordId = made.row.id, path = storagePath(a.orgId, recordId, `${randomUUID()}-${name}`);
    const { data: att, error } = await sb.from('attachments').insert({
      organization_id: a.orgId, record_id: recordId, resource: 'documents', file_name: name, stored_name: path, mime: f.type || 'application/octet-stream', size: f.size,
      uploaded_by_id: a.userId, uploaded_by_name: a.name, document_key: randomUUID(), revision: 1, revision_label: revisionLabel(1), is_latest: true, note: null, folder_key: projectId ? bucketKey(projectId, 'contracts') : UNFILED,
    }).select('id').single();
    const signed = att && !error ? await sb.storage.from(storageBucket()).createSignedUploadUrl(path) : null;
    if (!att || error || !signed?.data) { await discardDocs(a, [...out.map(x => x.id), ...(att ? [att.id] : [])]); return { error: 'The file could not be added to Documents.', status: 403 }; }
    out.push({ id: att.id, recordId, name, url: signed.data.signedUrl });
  }
  return { files: out };
}
/** Removes register entries whose upload never finished. A file that did arrive is left alone. */
export async function discardDocs(a: AuthCtx, ids: string[]) {
  if (!ids.length) return;
  const admin = supabaseAdmin(), since = new Date(Date.now() - 3600_000).toISOString();
  const { data } = await admin.from('attachments').select('id,record_id,stored_name').eq('organization_id', a.orgId).eq('resource', 'documents').eq('uploaded_by_id', a.userId).gte('created_at', since).in('id', ids);
  for (const f of data || []) {
    const { data: exists } = await admin.storage.from(storageBucket()).exists(f.stored_name);
    if (exists) continue;
    await admin.from('attachments').delete().eq('id', f.id).eq('organization_id', a.orgId);
    await admin.from('records').delete().eq('id', f.record_id).eq('organization_id', a.orgId).eq('resource', 'documents');
  }
}
/** A document that was in no job belongs to the job its file was moved to. */
export async function followJob(a: AuthCtx, recordId: string, projectId: string) {
  const row = await getRecord(a.orgId, 'documents', recordId);
  if (row && !row.projectId) await updateRecord(a.orgId, a.userId, a.name, getResource('documents')!, recordId, { projectId });
}
/** Files kept without a job move into the job. Others stay where they are. */
export async function fileDocs(a: AuthCtx, ids: string[], projectId: string): Promise<number> {
  const scope = await buildScope(a);
  if (!ids.length || !canKeepDocs(a) || !(await getRecord(a.orgId, 'projects', projectId, scope))) return 0;
  const sb = await supabase();
  const { data } = await sb.from('attachments').update({ folder_key: bucketKey(projectId, 'contracts') }).eq('organization_id', a.orgId).eq('resource', 'documents').eq('folder_key', UNFILED).in('id', ids).select('record_id');
  for (const f of data || []) await followJob(a, String(f.record_id), projectId);
  if (data?.length) await logActivity(a.orgId, a.userId, a.name, 'UPDATE', 'documents', `Filed ${data.length === 1 ? 'a document' : `${data.length} documents`} under a job`);
  return data?.length || 0;
}
