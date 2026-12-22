'use client';
/* Personal choices: the currency amounts are shown in, and light or dark. */
import { useEffect, useState } from 'react';
import { Icon } from './ui';
import { useDisplayCurrency } from './DisplayCurrencyProvider';
import { CURRENCY_LABELS } from '@/lib/currency';

export default function AccountOptions() {
  const display = useDisplayCurrency();
  const [dark, setDark] = useState(false);
  useEffect(() => { setDark(document.documentElement.classList.contains('dark')); }, []);
  function toggleTheme() {
    const next = !dark; setDark(next);
    localStorage.setItem('buildops-theme', next ? 'dark' : 'light');
    document.documentElement.classList.toggle('dark', next);
  }
  return <div className="space-y-1">
    <label className="block px-2 py-1.5 text-xs font-medium">Show money in
      <select data-testid="topbar-currency" className="select mt-1.5" value={display.preference || ''} onChange={e => display.setPreference(e.target.value || null)}>
        <option value="">Company currency ({display.baseCurrency})</option>
        {display.options.map(code => <option key={code} value={code}>{code} · {CURRENCY_LABELS[code] || code}</option>)}
      </select>
      <span className="mt-1 block font-normal leading-relaxed muted">Only changes what you see. Reports, PDFs and saved records stay the same.</span>
    </label>
    <button type="button" onClick={toggleTheme} className="flex min-h-9 w-full items-center gap-2 rounded-md px-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-ink-800"><Icon name={dark ? 'Sun' : 'Moon'} size={14}/>{dark ? 'Use light colours' : 'Use dark colours'}</button>
  </div>;
}
