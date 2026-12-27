'use client';
/* What the server knew about the caller when it drew the page: role, sections
 * and whether data may be shown. Lets a page ask for data before `meta` arrives.
 * It only decides what to ask for. The server still checks every request. */
import { createContext, useContext } from 'react';
import type { StartAccess } from '@/lib/early-requests';

const Ctx = createContext<StartAccess | null>(null);
export const useStartAccess = () => useContext(Ctx);
export default function StartAccessProvider({ value, children }: { value: StartAccess; children: React.ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
