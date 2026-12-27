import type { Match } from "../api/types.js";
import { ballsLeft, oversText, requiredRate, runRate } from "../lib/format.js";
import { Badge } from "./ui.js";

/**
 * The big live score: current innings total, overs, run rates and chase math.
 */
export default function LiveScoreboard({ match }: { match: Match }) {
  const current =
    match.innings.find((innings) => innings.number === match.currentInningsNumber) ??
    match.innings[match.innings.length - 1];

  if (!current || current.status === "NOT_STARTED") {
    return (
      <div className="rounded-xl border border-line bg-surface p-6 text-center text-sm text-dim">
        The match hasn't started yet.
      </div>
    );
  }

  const isChasing = current.target !== null;
  const runsNeeded = isChasing ? Math.max(0, (current.target ?? 0) - current.totalRuns) : 0;
  const left = ballsLeft(current.legalBalls);

  return (
    <section
      aria-label="Live score"
      className="rounded-xl border border-accent/30 bg-surface p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-dim">{current.battingTeam} batting</p>
          <p className="mt-1 text-4xl font-black tracking-tight sm:text-5xl">
            {current.totalRuns}
            <span className="text-dim">/</span>
            {current.wickets}
          </p>
          <p className="mt-1 text-sm text-dim">
            <span className="font-semibold text-ink">{oversText(current.legalBalls)}</span> overs
            <span className="mx-2 text-line">|</span>
            RR <span className="font-semibold text-ink">{runRate(current.totalRuns, current.legalBalls)}</span>
          </p>
        </div>

        <div className="text-right">
          {isChasing ? (
            <>
              <Badge tone={runsNeeded <= 0 ? "green" : "amber"}>
                {runsNeeded <= 0 ? "Target reached" : `Need ${runsNeeded} off ${left}`}
              </Badge>
              <p className="mt-2 text-sm text-dim">
                RRR{" "}
                <span className="font-semibold text-ink">
                  {requiredRate(runsNeeded, left)}
                </span>
              </p>
              <p className="mt-1 text-xs text-dim">
                Target {current.target} · {current.bowlingTeam} to bowl
              </p>
            </>
          ) : (
            <p className="text-sm text-dim">
              {current.bowlingTeam} bowling
              <br />
              <span className="text-xs">20-over innings</span>
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
