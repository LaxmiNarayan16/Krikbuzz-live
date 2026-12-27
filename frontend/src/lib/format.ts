/** Formatting helpers — pure functions shared across components. */

/** Legal balls → overs string, e.g. 13 → "2.1". */
export function oversText(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

/** Current run rate from runs and legal balls. */
export function runRate(runs: number, legalBalls: number): string {
  if (legalBalls === 0) return "0.00";
  return ((runs * 6) / legalBalls).toFixed(2);
}

/** Required run rate for a chase: `target` runs off `ballsLeft` balls. */
export function requiredRate(runsNeeded: number, ballsLeft: number): string {
  if (ballsLeft <= 0) return "—";
  return ((runsNeeded * 6) / ballsLeft).toFixed(2);
}

/** Balls remaining in a 20-over innings. */
export function ballsLeft(legalBalls: number, totalOvers = 20): number {
  return Math.max(0, totalOvers * 6 - legalBalls);
}

/** "just now" / "3m ago" style label for ISO timestamps. */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(iso)) / 1000));
  if (seconds < 10) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/** Clock time for chat/feed rows, e.g. "21:04". */
export function clockTime(iso: string): string {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}
