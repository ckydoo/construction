const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const UUIDS = new RegExp(UUID.source, 'gi');

/** Audit rows keep record ids for tracing. Drop them where people read them. */
export function activityText(detail: unknown): string {
  const raw = String(detail ?? '');
  if (/^Receipt [0-9a-f-]{36};/i.test(raw)) {
    const number = /number ([^;]+)/i.exec(raw)?.[1]?.trim();
    if (number) return `Recorded receipt ${number}`;
    if (/batch /i.test(raw)) return 'Matched a receipt to its invoices';
  }
  const parts = raw.split(';').map(p => p.trim()).filter(Boolean);
  const kept = parts.filter(p => !UUID.test(p));
  const text = (kept.length ? kept : parts.slice(0, 1).map(p => p.replace(UUIDS, '')))
    .join('; ').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim();
  return text || 'Updated a record';
}

/** The award note stores the user's id beside their name; hide it on screen. */
export const withoutIds = (text: unknown) => String(text ?? '').replace(new RegExp(`\\s*\\(${UUID.source}\\)`, 'gi'), '');
