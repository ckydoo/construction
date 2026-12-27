/* Asks for a page's first data while its scripts are still downloading.
 * The workspace layout writes the script below into the page, so on a slow
 * connection the answers are on their way before React has started. apiGet then
 * picks each answer up once. Anything not picked up soon is thrown away, so a
 * later refresh always asks the server again. */
import { canRead, isExternal, seesProfit } from './catalog';
import { moduleEnabled, resourceFullyEnabled, type ConfigLike } from './module-visibility';

/** What the server already knows about the caller when it draws the page. */
export type StartAccess = { role: string; config: ConfigLike; allowed: boolean };

/** Which extra answers Home needs. Ask only for what this company has switched
 * on and this role may see; anything else answers 403. */
export function homeNeeds({ role, config, allowed }: StartAccess) {
  const on = (id: string) => resourceFullyEnabled(config, id) && canRead(role, id);
  const mod = (id: string) => moduleEnabled(config, id);
  const team = allowed && !!role && !isExternal(role);
  return {
    overview: allowed,
    work: team && mod('dashboard'),
    profitability: allowed && seesProfit(role) && mod('reports') && on('projects'),
    threeWay: team && mod('procurement') && mod('finance') && on('purchaseOrders') && on('apBills'),
  };
}

const MAX_AGE = 15_000;
type Early = Record<string, { at: number; response: Promise<Response> }>;

export function earlyRequestsScript(org: string, access: StartAccess): string {
  const url = (suffix: string) => `/api/${encodeURIComponent(org)}/${suffix}`;
  const needs = homeNeeds(access);
  const home = [needs.overview && 'overview', needs.work && 'work-items', needs.profitability && 'profitability', needs.threeWay && 'three-way-match']
    .filter((x): x is string => !!x).map(url);
  const list = (urls: string[]) => JSON.stringify(urls).replace(/</g, '\\u003c');
  return `(function(){var u=${list([url('meta?scope=page')])};if(/\\/dashboard\\/?$/.test(location.pathname))u=u.concat(${list(home)});var e=window.__mylaEarly={};u.forEach(function(p){var r=fetch(p,{headers:{'Content-Type':'application/json'}});r.catch(function(){});e[p]={at:Date.now(),response:r}})})()`;
}

/** The answer already on its way for this address, if there is a fresh one. */
export function takeEarly(path: string): Promise<Response> | null {
  const early: Early | undefined = typeof window === 'undefined' ? undefined : (window as any).__mylaEarly;
  const found = early?.[path];
  if (!early || !found) return null;
  delete early[path];
  return Date.now() - found.at < MAX_AGE ? found.response : null;
}
