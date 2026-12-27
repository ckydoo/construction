'use client';
/* A button that opens a short list of actions: a menu beside the button on a
 * computer, a sheet at the bottom of the screen on a phone. */
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from '@/components/AppLink';
import { Icon } from './ui';
import Overlay from './Overlay';

export type MenuAction = {
  label: string; icon?: string; danger?: boolean; checked?: boolean;
  /** One of these: go somewhere, download, act, or show a second list. */
  href?: string; download?: boolean; onSelect?: () => void; items?: MenuAction[];
  /** Leaves the menu open, for choices made one after another. */
  keepOpen?: boolean;
};

const WIDTH = 248;
export default function ActionMenu({ label, title, items, icon = 'MoreHorizontal', text, variant = 'outline', className = '', testId }: {
  /** Read out for the button. */ label: string;
  /** Shown at the top of the sheet on a phone. */ title?: string;
  items: MenuAction[]; icon?: string; text?: string; variant?: 'outline' | 'ghost' | 'primary'; className?: string; testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState<string | null>(null);
  const [place, setPlace] = useState<{ sheet: boolean; left: number; top?: number; bottom?: number }>({ sheet: false, left: 0 });
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const sub = path ? items.find(i => i.label === path && i.items) : undefined;
  const shown = sub?.items || items;

  const close = useCallback((focus = true) => { setOpen(false); setPath(null); if (focus) trigger.current?.focus({ preventScroll: true }); }, []);
  const show = () => {
    const r = trigger.current?.getBoundingClientRect(); if (!r) return;
    const below = window.innerHeight - r.bottom, up = below < 320 && r.top > below;
    setPlace({ sheet: window.innerWidth < 640, left: Math.max(8, Math.min(window.innerWidth - WIDTH - 8, r.right - WIDTH)), ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }) });
    setPath(null); setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { const t = e.target as Node; if (!panel.current?.contains(t) && !trigger.current?.contains(t)) close(false); };
    // The menu is fixed to the screen, so it closes when its button moves away from it.
    const at = trigger.current?.getBoundingClientRect();
    const moved = () => { const now = trigger.current?.getBoundingClientRect(); if (!at || !now || Math.abs(now.top - at.top) > 2 || Math.abs(now.left - at.left) > 2) close(false); };
    document.addEventListener('mousedown', away);
    window.addEventListener('resize', moved);
    if (!place.sheet) window.addEventListener('scroll', moved, true); else document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('resize', moved); window.removeEventListener('scroll', moved, true); if (place.sheet) document.body.style.overflow = ''; };
  }, [open, place.sheet, close]);
  useEffect(() => {
    if (!open) return;
    // The phone sheet is drawn one step later than the button press.
    const frame = requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [open, path]);

  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); e.nativeEvent.stopImmediatePropagation(); close(); return; }
    if (e.key === 'Tab') { close(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const all = Array.from(panel.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') || []), at = all.indexOf(document.activeElement as HTMLElement);
    all[e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  };
  const row = (danger?: boolean) => `flex w-full items-center gap-3 rounded-md px-2.5 text-left font-medium outline-none hover:bg-slate-100 focus-visible:bg-slate-100 dark:hover:bg-ink-800 dark:focus-visible:bg-ink-800 ${place.sheet ? 'min-h-12 text-[15px]' : 'min-h-9 text-[13px]'} ${danger ? 'text-red-700 dark:text-red-300' : 'text-ink-900 dark:text-slate-100'}`;
  const item = (a: MenuAction) => {
    const body = <>{a.checked !== undefined ? <Icon name="Check" size={16} className={a.checked ? 'text-brand-700 dark:text-brand-300' : 'invisible'}/> : a.icon ? <Icon name={a.icon} size={16} className={a.danger ? '' : 'muted'}/> : null}<span className="min-w-0 flex-1">{a.label}</span>{a.items && <Icon name="ChevronRight" size={15} className="muted"/>}</>;
    if (a.href && a.download) return <a key={a.label} role="menuitem" tabIndex={-1} href={a.href} download onClick={() => close()} className={row(a.danger)}>{body}</a>;
    if (a.href) return <Link key={a.label} role="menuitem" tabIndex={-1} href={a.href} onClick={() => close(false)} className={row(a.danger)}>{body}</Link>;
    return <button key={a.label} type="button" role={a.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'} aria-checked={a.checked} aria-haspopup={a.items ? 'menu' : undefined} tabIndex={-1} className={row(a.danger)}
      onClick={() => { if (a.items) { setPath(a.label); return; } if (!a.keepOpen) close(); a.onSelect?.(); }}>{body}</button>;
  };
  if (!items.length) return null;
  const list = <div role="menu" id={id} aria-label={sub?.label || label} className="max-h-[min(60vh,420px)] space-y-0.5 overflow-y-auto">
    {sub && <button type="button" role="menuitem" tabIndex={-1} onClick={() => setPath(null)} className={`${row()} muted`}><Icon name="ChevronLeft" size={16}/>{sub.label}</button>}
    {shown.map(item)}
  </div>;
  // A click inside must not reach the row or card behind the menu.
  return <span className="inline-flex" onClick={e => e.stopPropagation()}>
    <button ref={trigger} type="button" data-testid={testId} aria-label={label} title={text ? undefined : label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      className={`${variant === 'primary' ? 'btn-primary' : variant === 'ghost' ? 'btn-ghost' : 'btn-outline'} ${text ? 'btn-md' : 'btn-icon'} ${className}`} onClick={() => open ? close() : show()}>
      <Icon name={icon} size={text ? 16 : 18}/>{text}
    </button>
    {open && (place.sheet
      ? <Overlay kind="action-menu" className="mobile-form-surface z-[70] flex items-end bg-ink-950/45" onClick={e => { if (e.target === e.currentTarget) close(); }}>
        <div ref={panel} onKeyDown={onKey} className="w-full rounded-t-2xl bg-white p-4 pb-[max(20px,env(safe-area-inset-bottom))] dark:bg-ink-900">{title && <p className="mb-2 px-2.5 text-[17px] font-semibold text-ink-900 dark:text-white">{title}</p>}{list}</div>
      </Overlay>
      : createPortal(<div ref={panel} onKeyDown={onKey} style={{ position: 'fixed', width: WIDTH, left: place.left, top: place.top, bottom: place.bottom }} className="z-[70] rounded-lg border divider bg-white p-1.5 shadow-lg dark:bg-ink-900">{list}</div>, document.body))}
  </span>;
}
