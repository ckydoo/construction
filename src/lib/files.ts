/* Supabase Storage conventions. Binaries live in a private bucket; metadata
 * lives in public.attachments (Postgres) with RLS. Local disk is retired. */
export const MAX_FILE_BYTES = 12 * 1024 * 1024;
export const DEFAULT_BUCKET = 'buildops-documents';
export const storageBucket = () => (process.env.SUPABASE_STORAGE_BUCKET || DEFAULT_BUCKET).trim() || DEFAULT_BUCKET;

/** <org-uuid>/<record-id>/<uuid>-<safe-name> — parsed by app_storage_allowed(). */
export function storagePath(orgId: string, recordId: string, storedName: string): string {
  return `${orgId}/${recordId}/${storedName}`;
}

export function safeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._()\- ]/g, '_').slice(0, 160) || 'file';
}

export const revisionLabel = (n: number) => `Rev ${n <= 26 ? String.fromCharCode(64 + n) : 'R' + n}`;

/** Types a browser only displays. Anything else, such as a web page or an SVG,
 * could run code as the signed-in person, so it is always downloaded. */
const SHOWN_IN_BROWSER = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp', 'text/plain']);
const plainType = (mime: unknown) => String(mime || '').split(';')[0].trim().toLowerCase();
export const isShownImage = (mime: unknown) => plainType(mime).startsWith('image/') && SHOWN_IN_BROWSER.has(plainType(mime));

/** Headers for handing a stored file to the browser. The stored type comes from whoever uploaded it, so it is not trusted. */
export function fileHeaders(mime: unknown, fileName: string): Record<string, string> {
  const type = plainType(mime), shown = SHOWN_IN_BROWSER.has(type);
  return {
    'Content-Type': !shown ? 'application/octet-stream' : type === 'text/plain' ? 'text/plain; charset=utf-8' : type,
    'Content-Disposition': `${shown ? 'inline' : 'attachment'}; filename="${fileName.replace(/[^\x20-\x7e]|["\\]/g, '')}"`,
    'X-Content-Type-Options': 'nosniff',
  };
}
