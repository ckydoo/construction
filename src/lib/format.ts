export function money(v: unknown, currency = 'USD', compact = false): string {
  const n = Number(v || 0);
  if (!isFinite(n)) return '—';
  // Short and full amounts share one currency sign and put the minus in front.
  try {
    if (compact && Math.abs(n) >= 1_000) return new Intl.NumberFormat('en-ZW', { style:'currency', currency, notation:'compact', maximumFractionDigits:1 }).format(n);
    return new Intl.NumberFormat('en-ZW', { style:'currency', currency, maximumFractionDigits: n % 1 === 0 ? 0 : 2 }).format(n);
  } catch { return `${currency} ${n.toLocaleString()}`; }
}
export function num(v: unknown, digits = 0): string {
  const n = Number(v || 0); return isFinite(n) ? n.toLocaleString('en-ZW',{maximumFractionDigits:digits}) : '—';
}
export function date(v: unknown): string {
  if (!v) return '—';
  const d = new Date(String(v)); if (isNaN(d.getTime())) return String(v);
  return d.toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'});
}
export function dateShort(v: unknown): string {
  if (!v) return '—';
  const d = new Date(String(v)); if (isNaN(d.getTime())) return String(v);
  return d.toLocaleDateString('en-GB',{day:'2-digit',month:'short'});
}
export function ago(v: unknown): string {
  if (!v) return '';
  const diff = Date.now() - new Date(String(v)).getTime();
  const m = Math.floor(diff/60000);
  if (m < 1) return 'just now'; if (m < 60) return `${m}m ago`;
  const h = Math.floor(m/60); if (h < 24) return `${h}h ago`;
  const d = Math.floor(h/24); if (d < 30) return `${d}d ago`;
  return date(v);
}
export function initials(name?: string): string {
  return (name||'?').split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0].toUpperCase()).join('');
}
export function pct(v: unknown): string { return `${Number(v||0).toFixed(0)}%`; }
export function csvCell(v: unknown): string {
  let s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  // Spreadsheet programs can interpret text as a formula even inside a quoted
  // CSV cell. Preserve actual numeric negatives, but neutralize risky text.
  if (typeof v === 'string' && (/^[\t\r\n]/.test(s) || /^[\s\uFEFF]*[=+\-@]/.test(s))) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g,'""')}"` : s;
}
/** A date in a list: "4 January", with the year only when it is not this one. */
export function dayMonth(v: unknown): string {
  if (!v) return '—';
  const d = new Date(String(v)); if (isNaN(d.getTime())) return String(v);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
}
