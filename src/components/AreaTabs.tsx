'use client';
/* The tabs inside one menu link, e.g. Finances: client invoices, supplier bills… */
import { useEffect, useRef } from 'react';
import Link from '@/components/AppLink';
import type { MenuArea, MenuTab } from '@/lib/workspace-menu';

export const AREA_ACTIONS = 'area-actions';
const TEST_IDS: Record<string, string> = { library: 'nav-library', 'three-way-match': 'nav-three-way-match', profitability: 'nav-profitability' };

export default function AreaTabs({ org, area, tab, pageId, showAbout }: { org: string; area: MenuArea; tab: MenuTab; pageId: string; showAbout: boolean }) {
  const row = useRef<HTMLElement>(null);
  // On a phone the row scrolls sideways, so bring the open tab into view.
  useEffect(() => {
    const el = row.current, open = el?.querySelector<HTMLElement>('[aria-current]');
    if (el && open) el.scrollLeft = open.offsetLeft - el.offsetLeft - 16;
  }, [area.id, tab.label]);
  return <div className="mb-5">
    <div className="flex items-start justify-between gap-3">
      <h1 className="page-title">{area.label}</h1>
      {/* The open list puts its one main button here. */}
      <div id={AREA_ACTIONS} className="flex shrink-0 items-center gap-2"/>
    </div>
    {showAbout && area.about && <p className="mt-1 text-[15px] muted">{area.about}</p>}
    {area.tabs.length > 1 && <nav ref={row} aria-label={`${area.label} pages`} className="area-tabs mt-3 flex gap-x-6 overflow-x-auto lg:flex-wrap lg:overflow-visible">
      {area.tabs.map(t => <Link key={t.label} href={`/${org}${t.href}`} data-testid={TEST_IDS[t.pages[0].id]} aria-current={t === tab ? (t.pages.length > 1 ? 'true' : 'page') : undefined}
        className={`flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 text-sm transition ${t === tab ? 'border-brand-500 font-semibold text-ink-900 dark:text-white' : 'border-transparent font-medium muted hover:text-ink-900 dark:hover:text-white'}`}>{t.label}</Link>)}
    </nav>}
    {tab.pages.length > 1 && <nav aria-label={`${tab.label} pages`} className="mt-3 flex flex-wrap gap-2">
      {tab.pages.map(p => <Link key={p.id} href={`/${org}${p.href}`} data-testid={TEST_IDS[p.id]} aria-current={p.id === pageId ? 'page' : undefined}
        className={`flex min-h-9 items-center rounded-full border px-3.5 text-[13px] font-medium transition ${p.id === pageId ? 'border-ink-900 bg-ink-900 text-white dark:border-white dark:bg-white dark:text-ink-900' : 'divider bg-white text-ink-700 hover:bg-slate-50 dark:bg-ink-900 dark:text-slate-200 dark:hover:bg-ink-800'}`}>{p.label}</Link>)}
    </nav>}
  </div>;
}
