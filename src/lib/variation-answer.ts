/* Records a client's answer to one variation. Both ways in end here: the signed
 * link they were sent, and their own client login. The caller has already
 * checked that this person may answer for the client. */
import { notifyUsersByCategory, roleUserIds } from './notification-service';
import { toRow } from './records';
import { syncExtraTime } from './extra-time';
import { supabaseAdmin } from './supabase';
import { WORKFLOW_RULES } from './workflow';

type Answer = { decision: unknown; by: string; note?: unknown; userId?: string };
export async function answerVariation(rec: any, { decision: given, by, note: words, userId }: Answer): Promise<{ ok: true; answer: string } | { ok: false; error: string; status: number }> {
  const fail = (error: string, status: number) => ({ ok: false as const, error, status });
  const row = toRow(rec), admin = supabaseAdmin();
  const decision = given === 'APPROVED' ? 'APPROVED' : given === 'DECLINED' ? 'DECLINED' : '', note = String(words || '').trim().slice(0, 1000);
  if (!decision) return fail('Choose approve or decline.', 400);
  if (!['SUBMITTED', 'UNDER_REVIEW'].includes(String(rec.status)) || row.clientDecision) return fail('This variation has already been answered.', 409);

  const data = { ...rec.data, clientDecision: decision, clientDecisionBy: by, clientDecisionAt: new Date().toISOString(), clientNote: note };
  const save = (status: string) => admin.from('records').update({ status, data: { ...data, status } }).eq('id', rec.id).eq('updated_at', rec.updated_at).select('id').maybeSingle();
  let saved = await save(decision === 'APPROVED' ? 'APPROVED' : 'REJECTED'), waiting = false;
  // Where the database keeps approval to signed-in staff, the answer is still recorded and one of them confirms it.
  if (saved.error && saved.error.code === 'P0001') { waiting = true; saved = await save(String(rec.status)); }
  if (saved.error) { console.error('Variation answer not saved', saved.error.message); return fail('Your answer could not be saved. Please try again.', 500); }
  if (!saved.data) return fail('This variation changed a moment ago. Refresh the page and look again.', 409);

  const time = waiting ? {} : await syncExtraTime(rec.organization_id, { id: rec.id, projectId: rec.project_id, timeExtension: rec.data?.timeExtension }, rec.status, decision === 'APPROVED' ? 'APPROVED' : 'REJECTED');
  const word = decision === 'APPROVED' ? 'approved' : 'declined', label = `${row.number || ''} ${row.name || ''}`.trim();
  try {
    await admin.from('audit_logs').insert({ organization_id: rec.organization_id, user_id: userId || null, actor: `${by} (client)`, action: decision === 'APPROVED' ? 'APPROVE' : 'UPDATE', resource: 'changeOrders', detail: `Client ${word} variation “${label}”${note ? `: ${note}` : ''}` });
    if (time.log) await admin.from('audit_logs').insert({ organization_id: rec.organization_id, user_id: null, actor: 'Myla', action: 'UPDATE', resource: 'projects', detail: time.log });
    const roles = Array.from(new Set(WORKFLOW_RULES.find(r => r.resource === 'changeOrders')!.actions.flatMap(x => x.roles)));
    await notifyUsersByCategory(rec.organization_id, await roleUserIds(rec.organization_id, roles), 'approvals', `Variation ${word} by the client`,
      `${by} ${word} ${label}.${waiting && decision === 'APPROVED' ? ' Approve it in Myla to add it to the contract.' : ''}${time.warning ? ` ${time.warning}` : ''}`, decision === 'APPROVED' ? 'SUCCESS' : 'WARNING', `/projects/${rec.project_id}?tab=finances`, `variation-answer:${rec.id}:${data.clientDecisionAt}`);
  } catch { /* the answer is saved; a missed notification must not undo it */ }
  return { ok: true, answer: decision };
}
