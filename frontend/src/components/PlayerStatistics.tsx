import { useMemo } from "react";
import type { Ball } from "../api/types.js";
import { EmptyState, SectionTitle } from "./ui.js";

interface BatterStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
}

interface BowlerStat {
  name: string;
  balls: number;
  runs: number;
  wickets: number;
}

/**
 * Player statistics aggregated client-side from the ball feed (real data,
 * never fixtures): batters by runs, bowlers by wickets then economy.
 */
export default function PlayerStatistics({
  balls,
  inningsNumber,
}: {
  balls: Ball[];
  inningsNumber: number;
}) {
  const { batters, bowlers } = useMemo(() => {
    const bat = new Map<string, BatterStat>();
    const bowl = new Map<string, BowlerStat>();

    for (const ball of balls) {
      if (ball.inningsNumber !== inningsNumber) continue;

      const batter = bat.get(ball.batter) ?? {
        name: ball.batter,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        out: false,
      };
      // `runs` = runs off the bat (batter); `extraRuns` = wides/no-balls
      // (neither counts to the batter, both count to the bowler here).
      batter.runs += ball.runs;
      if (ball.extraType !== "WIDE" && ball.extraType !== "NO_BALL") batter.balls += 1;
      if (ball.runs === 4) batter.fours += 1;
      if (ball.runs === 6) batter.sixes += 1;
      if (ball.isWicket) batter.out = true;
      bat.set(ball.batter, batter);

      const bowler = bowl.get(ball.bowler) ?? {
        name: ball.bowler,
        balls: 0,
        runs: 0,
        wickets: 0,
      };
      if (ball.extraType !== "WIDE" && ball.extraType !== "NO_BALL") bowler.balls += 1;
      if (ball.extraType !== "BYE" && ball.extraType !== "LEG_BYE") {
        bowler.runs += ball.runs + ball.extraRuns;
      }
      if (ball.isWicket && ball.wicketKind !== "run out") bowler.wickets += 1;
      bowl.set(ball.bowler, bowler);
    }

    const topBatters = [...bat.values()]
      .sort((a, b) => b.runs - a.runs || b.balls - a.balls)
      .slice(0, 5);
    const topBowlers = [...bowl.values()]
      .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
      .slice(0, 5);

    return { batters: topBatters, bowlers: topBowlers };
  }, [balls, inningsNumber]);

  if (batters.length === 0 && bowlers.length === 0) {
    return (
      <div>
        <SectionTitle>Player statistics</SectionTitle>
        <EmptyState message="No deliveries yet — stats appear with the first ball." />
      </div>
    );
  }

  return (
    <div>
      <SectionTitle>Player statistics</SectionTitle>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-accent-2">
            Top batters
          </h3>
          <ul className="space-y-1.5">
            {batters.map(( batter) => (
              <li
                key={batter.name}
                className="flex items-center justify-between rounded-lg bg-surface-2 px-3 py-2 text-sm"
              >
                <span className="truncate font-medium">
                  {batter.name}
                  {batter.out && <span className="ml-1.5 text-wicket" title="out">✕</span>}
                </span>
                <span className="whitespace-nowrap text-dim">
                  <span className="font-bold text-ink">{batter.runs}</span> ({batter.balls})
                  {batter.fours > 0 && <span className="ml-1.5 text-boundary">4×{batter.fours}</span>}
                  {batter.sixes > 0 && <span className="ml-1.5 text-six">6×{batter.sixes}</span>}
                </span>
              </li>
            ))}
            {batters.length === 0 && (
              <li className="text-sm text-dim">No batters yet.</li>
            )}
          </ul>
        </div>

        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-accent-2">
            Top bowlers
          </h3>
          <ul className="space-y-1.5">
            {bowlers.map((bowler) => (
              <li
                key={bowler.name}
                className="flex items-center justify-between rounded-lg bg-surface-2 px-3 py-2 text-sm"
              >
                <span className="truncate font-medium">{bowler.name}</span>
                <span className="whitespace-nowrap text-dim">
                  <span className="font-bold text-ink">{bowler.wickets}</span>/
                  {bowler.runs} ({Math.floor(bowler.balls / 6)}.{bowler.balls % 6})
                </span>
              </li>
            ))}
            {bowlers.length === 0 && <li className="text-sm text-dim">No bowlers yet.</li>}
          </ul>
        </div>
      </div>
    </div>
  );
}
