/* Light, dark or follow the device. Saved on this device only. */
export type Appearance = 'light' | 'dark' | 'system';
const KEY = 'buildops-theme';
export const SIDEBAR_COOKIE = 'myla-sidebar';

export function readAppearance(): Appearance {
  try { const v = localStorage.getItem(KEY); return v === 'dark' || v === 'system' ? v : 'light'; } catch { return 'light'; }
}
export function applyAppearance(choice: Appearance = readAppearance()) {
  const dark = choice === 'dark' || (choice === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
}
export function saveAppearance(choice: Appearance) {
  try { localStorage.setItem(KEY, choice); } catch { /* private mode: applies until the page is closed */ }
  applyAppearance(choice);
}
/** Runs before the page is drawn, so dark mode never flashes white first. */
export const APPEARANCE_SCRIPT = `try{var t=localStorage.getItem('${KEY}');if(t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}`;
