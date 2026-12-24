import { createHash } from 'node:crypto';
/** A job has one first budget, whoever creates it and however often it is retried. */
export function initialBudgetId(orgId: string, projectId: string): string {
  const hex = createHash('sha256').update(`${orgId}:${projectId}:initial-job-budget`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
