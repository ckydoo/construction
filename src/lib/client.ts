import { userMessage } from './user-message';
import { takeEarly } from './early-requests';
export async function api<T=any>(path:string, init?:RequestInit):Promise<T> {
  const ask = () => fetch(path, { ...init, headers: { 'Content-Type':'application/json', ...(init?.headers||{}) } });
  const early = init ? null : takeEarly(path);
  const res = early ? await early.catch(ask) : await ask();
  if (!res.ok) {
    const body = await res.json().catch(()=>({ error:res.statusText }));
    const raw = typeof body.error === 'string' ? body.error
      : typeof body.error?.message === 'string' ? body.error.message
      : typeof res.statusText === 'string' ? res.statusText : '';
    const err:any = new Error(userMessage({ message: raw, status: res.status }));
    err.status = res.status;
    err.technicalMessage = raw;
    err.details = body.errors;
    err.code = body.code || body.error?.code || null;
    throw err;
  }
  return res.json();
}
/** Why a save was refused, field by field, as the server put it. Empty when it gave no reason. */
export const refusedFields = (e:any):string => e?.details && typeof e.details==='object'
  ? Object.values(e.details).filter((v):v is string=>typeof v==='string').join(' ') : '';
export const apiGet = <T=any>(p:string)=>api<T>(p);
export const apiSend = <T=any>(p:string,method:string,body?:any)=>api<T>(p,{method,body:body===undefined?undefined:JSON.stringify(body)});
/** What every page needs to know about the caller. Leaves out the list definitions, which
 * are already in the page's own code, and the team lists that only Settings shows. */
export const PAGE_META = 'meta?scope=page';
export const orgApi = (org:string,suffix:string)=>`/api/${encodeURIComponent(org)}/${suffix}`;
