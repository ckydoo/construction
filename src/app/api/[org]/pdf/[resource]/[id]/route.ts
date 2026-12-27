import { NextResponse } from 'next/server';
import { apiAuth } from '@/lib/auth';
import { buildDocumentPdf } from '@/lib/document-pdf';

export async function GET(req: Request, { params }: { params: Promise<{ org: string; resource: string; id: string }> }) {
  const { org, resource, id } = await params;
  const a = await apiAuth(org); if (!a) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  // One person's payslip from a payroll period.
  const person = new URL(req.url).searchParams.get('person');
  const built = await buildDocumentPdf(a, resource, id, person === null ? undefined : /^\d{1,4}$/.test(person) ? Number(person) : -1);
  if (built.error) return built.error;
  return new NextResponse(new Uint8Array(built.document.bytes), { headers: {
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${built.document.filename}"`,
    'Cache-Control': 'no-store',
  } });
}
