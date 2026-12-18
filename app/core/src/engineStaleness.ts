// The behind-stable rule (engine-version-updates spec D16). An engine is behind
// stable when today is more than 14 days after the stable date of the next
// major, which engine.json carries. Days count in UTC calendar days. No network
// call: the warning works offline.

export const BEHIND_STABLE_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

function utcDay(date: Date): number {
  return Math.floor(date.getTime() / DAY_MS);
}

export function isBehindStable(nextStableDate: string | null, today: Date): boolean {
  if (nextStableDate === null) return false;
  const next = new Date(`${nextStableDate}T00:00:00Z`);
  if (Number.isNaN(next.getTime())) {
    throw new Error(`nextStableDate ${JSON.stringify(nextStableDate)} is not a YYYY-MM-DD date`);
  }
  return utcDay(today) - utcDay(next) > BEHIND_STABLE_DAYS;
}

// The first day the engine counts as behind stable, as YYYY-MM-DD.
export function behindStableSince(nextStableDate: string): string {
  const next = new Date(`${nextStableDate}T00:00:00Z`);
  return new Date(next.getTime() + (BEHIND_STABLE_DAYS + 1) * DAY_MS).toISOString().slice(0, 10);
}
