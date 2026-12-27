/** Money to the cent, with half a cent going up. A figure such as 14.375 is held
 *  by the computer as 14.374999…, so it is cleaned before it is rounded. */
export function round2(v: number): number {
  if (!Number.isFinite(v)) return v;
  return (Math.sign(v) * Math.round(Number((Math.abs(v) * 100).toPrecision(14))) / 100) || 0;
}
