import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { buildScope } from '@/lib/access';
import { billingGuard } from '@/lib/guard';
import { docFileProblem, MAX_DOC_FILES } from '@/lib/doc-read';
import { canKeepDocs, discardDocs, fileDocs, startDocs } from '@/lib/doc-store';
import { CHAT_ID as ID } from '@/lib/myla-chats';

export const runtime = 'nodejs';
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
/** Keeps files in Documents: start an upload, drop one that failed, or file it under a job. */
export async function POST(req: Request, { params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const a = await apiAuth(org); if (!a) return reply({ error: 'Unauthorized' }, 401);
  const billing = billingGuard(a, { write: true }); if (billing) return billing;
  if (a.temporaryPassword) return reply({ error: 'Change your temporary password first.' }, 403);
  if (!canKeepDocs(a)) return reply({ error: 'Your role cannot add documents.', code: 'CANNOT_KEEP' }, 403);
  const b = await req.json().catch(() => null);
  const ids = (Array.isArray(b?.ids) ? b.ids : []).filter((x: unknown) => typeof x === 'string' && ID.test(x)).slice(0, MAX_DOC_FILES);
  const projectId = typeof b?.projectId === 'string' ? b.projectId.slice(0, 80) : '';
  if (b?.action === 'discard') { await discardDocs(a, ids); return reply({ ok: true }); }
  if (b?.action === 'file') return projectId && await fileDocs(a, ids, projectId) ? reply({ ok: true }) : reply({ error: 'The file could not be moved to this job.' }, 400);
  if (b?.action !== 'start' || !Array.isArray(b.files) || !b.files.length || b.files.length > MAX_DOC_FILES) return reply({ error: `Choose up to ${MAX_DOC_FILES} files.` }, 400);
  const files = b.files.map((f: any) => ({ name: String(f?.name || '').slice(0, 200), size: Math.max(0, Math.trunc(Number(f?.size)) || 0), type: String(f?.type || '').slice(0, 100) }));
  const problem = files.map((f: any) => docFileProblem(f.name, f.size, f.type)).find(Boolean); if (problem) return reply({ error: problem }, 400);
  // Staff who see only their own jobs cannot open a document that is in no job.
  if (!projectId && (await buildScope(a)).kind) return reply({ error: 'Choose a job to keep the file with.', code: 'CANNOT_KEEP' }, 403);
  const made = await startDocs(a, files, projectId);
  return 'error' in made ? reply({ error: made.error }, made.status) : reply(made, 201);
}
