'use client';
/* Personal choices: the currency amounts are shown in, and light or dark mode. */
import { useEffect, useState } from 'react';
import { Icon } from './ui';
import { useDisplayCurrency } from './DisplayCurrencyProvider';
import { CURRENCY_LABELS } from '@/lib/currency';
import { readAppearance, saveAppearance, type Appearance } from '@/lib/appearance';

const MODES: { id: Appearance; label: string; icon: string }[] = [
  { id: 'light', label: 'Light', icon: 'Sun' }, { id: 'dark', label: 'Dark', icon: 'Moon' }, { id: 'system', label: 'System', icon: 'Monitor' },
];

export default function AccountOptions() {
  const display = useDisplayCurrency();
  const [mode, setMode] = useState<Appearance>('light');
  useEffect(() => { setMode(readAppearance()); }, []);
  return <div className="space-y-2">
    <div role="group" aria-label="Appearance" className="px-2 py-1.5">
      <p className="text-xs font-medium">Appearance</p>
      <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-ink-950">
        {MODES.map(m => <button key={m.id} type="button" aria-pressed={mode === m.id} onClick={() => { setMode(m.id); saveAppearance(m.id); }}
          className={`flex min-h-8 items-center justify-center gap-1.5 rounded-md text-xs font-medium ${mode === m.id ? 'bg-white text-ink-900 shadow-card dark:bg-ink-800 dark:text-white' : 'muted hover:text-ink-900 dark:hover:text-white'}`}><Icon name={m.icon} size={14}/>{m.label}</button>)}
      </div>
    </div>
    <label className="block px-2 py-1.5 text-xs font-medium">Display currency
      <select data-testid="topbar-currency" className="select mt-1.5" value={display.preference || ''} onChange={e => display.setPreference(e.target.value || null)}>
        <option value="">Company currency ({display.baseCurrency})</option>
        {display.options.map(code => <option key={code} value={code}>{code} · {CURRENCY_LABELS[code] || code}</option>)}
      </select>
      <span className="mt-1 block font-normal leading-relaxed muted">Changes only what you see. Reports, PDFs and saved records stay the same.</span>
    </label>
  </div>;
}
