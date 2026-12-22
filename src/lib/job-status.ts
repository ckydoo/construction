/* One plain word for how a running job is doing, worst news first. */
import type { ProfitabilityJob } from './profitability';
export type JobStatus = { label: string; tone: 'red' | 'amber' | 'green' | 'slate'; rank: number };
type Running = { progress: number; health?: string; endDate?: string | null };

export function jobStatus(job: Running, money?: ProfitabilityJob, now = Date.now()): JobStatus {
  const end = job.endDate ? Date.parse(String(job.endDate).slice(0, 10)) : NaN;
  const late = Number.isFinite(end) && job.progress < 100 ? Math.floor((now - end) / 86_400_000) : 0;
  const weeks = Math.floor(late / 7);
  const known = money && money.forecastAvailable ? money : undefined;
  if (known && (known.forecastMargin < 0 || (known.budget > 0 && known.costVariance < -known.budget * 0.05))) return { label: known.forecastMargin < 0 ? 'Likely to lose money' : 'Likely over budget', tone: 'red', rank: 0 };
  if (late > 0) return { label: weeks ? `${weeks} week${weeks === 1 ? '' : 's'} late` : `${late} day${late === 1 ? '' : 's'} late`, tone: weeks >= 4 ? 'red' : 'amber', rank: 1 };
  if (known && known.budget > 0 && known.actualCost / known.budget > job.progress / 100 + 0.1) return { label: 'Spending too fast', tone: 'amber', rank: 2 };
  if (known && known.revisedContract > 0 && known.marginPct < 5) return { label: 'Low profit', tone: 'amber', rank: 3 };
  const health = String(job.health || '').toUpperCase();
  if (health && health !== 'ON_TRACK') return { label: health === 'AT_RISK' ? 'At risk' : 'Needs attention', tone: 'amber', rank: 4 };
  if (known && known.flags.includes('Cash gap on billed work')) return { label: 'Waiting for payment', tone: 'amber', rank: 5 };
  if (known && known.flags.includes('Underbilled for work done')) return { label: 'Invoice is behind', tone: 'amber', rank: 6 };
  if (money && !money.forecastAvailable) return { label: 'No budget yet', tone: 'slate', rank: 8 };
  return { label: 'On track', tone: 'green', rank: 9 };
}
