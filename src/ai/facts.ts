/**
 * Verified fact builders for AI features.
 *
 * Every AI answer/summary is grounded in these predefined queries — no
 * arbitrary SQL, no invented statistics. The same facts feed the
 * no-AI-key fallback so answers stay correct even offline.
 */
import type { Ball, Innings } from "@prisma/client";
import { getPrisma } from "../infrastructure/prisma.js";

export interface BattingFigure {
  name: string;
  runs: number;
  balls: number;
}

export interface BowlingFigure {
  name: string;
  wickets: number;
  conceded: number;
}

export function oversStr(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function inningsLine(innings: Innings): string {
  const overs = oversStr(innings.legalBalls);
  const target =
    innings.target !== null && innings.status === "IN_PROGRESS"
      ? ` (target ${innings.target})`
      : "";
  return `${innings.battingTeam} ${innings.totalRuns}/${innings.wickets} in ${overs} ov${target}`;
}

export function aggregateBatting(balls: Ball[]): BattingFigure[] {
  const byName = new Map<string, BattingFigure>();
  for (const ball of balls) {
    const figure = byName.get(ball.batter) ?? { name: ball.batter, runs: 0, balls: 0 };
    figure.runs += ball.runs;
    figure.balls += 1;
    byName.set(ball.batter, figure);
  }
  return [...byName.values()].sort((a, b) => b.runs - a.runs);
}

export function aggregateBowling(balls: Ball[]): BowlingFigure[] {
  const byName = new Map<string, BowlingFigure>();
  for (const ball of balls) {
    const figure = byName.get(ball.bowler) ?? { name: ball.bowler, wickets: 0, conceded: 0 };
    figure.conceded += ball.runs + ball.extraRuns;
    if (ball.isWicket && ball.wicketKind !== "run out") {
      figure.wickets += 1;
    }
    byName.set(ball.bowler, figure);
  }
  return [...byName.values()].sort(
    (a, b) => b.wickets - a.wickets || a.conceded - b.conceded,
  );
}

/** Balls of one innings, oldest first. */
export async function inningsBalls(matchId: string, inningsNumber: number): Promise<Ball[]> {
  return getPrisma().ball.findMany({
    where: { matchId, inningsNumber },
    orderBy: { seq: "asc" },
  });
}

export interface InningsFacts {
  lines: string[];
  topBatters: BattingFigure[];
  topBowlers: BowlingFigure[];
}

export async function inningsFacts(matchId: string, inningsNumber: number): Promise<InningsFacts> {
  const prisma = getPrisma();
  const innings = await prisma.innings.findUnique({
    where: { matchId_number: { matchId, number: inningsNumber } },
  });
  if (!innings) return { lines: [], topBatters: [], topBowlers: [] };

  const balls = await inningsBalls(matchId, inningsNumber);
  const topBatters = aggregateBatting(balls).slice(0, 3);
  const topBowlers = aggregateBowling(balls).slice(0, 3);

  const lines: string[] = [`Innings ${inningsNumber}: ${inningsLine(innings)}`];
  if (topBatters.length > 0) {
    lines.push(
      `Top batters: ${topBatters.map((b) => `${b.name} ${b.runs} (${b.balls} balls)`).join(", ")}`,
    );
  }
  if (topBowlers.length > 0) {
    lines.push(
      `Top bowlers: ${topBowlers.map((b) => `${b.name} ${b.wickets}/${b.conceded}`).join(", ")}`,
    );
  }
  if (balls.length > 0) {
    const last = balls[balls.length - 1];
    if (last) lines.push(`Last ball: ${last.description}`);
  }

  return { lines, topBatters, topBowlers };
}

/** Match-level facts: status, both innings, last delivery. */
export async function matchStateLines(matchId: string): Promise<string[]> {
  const prisma = getPrisma();
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: { innings: { orderBy: { number: "asc" } } },
  });
  if (!match) return [];

  const lines: string[] = [`Match: ${match.title} (${match.status})`];
  for (const innings of match.innings) {
    lines.push(inningsLine(innings));
  }
  if (match.currentInningsNumber === 2 && match.innings[0]) {
    const first = match.innings[0];
    const second = match.innings[1];
    if (second && second.status === "IN_PROGRESS") {
      const needed = Math.max(0, first.totalRuns + 1 - second.totalRuns);
      const ballsLeft = 120 - second.legalBalls;
      lines.push(`${second.battingTeam} need ${needed} runs from ${ballsLeft} balls`);
    }
  }
  const lastBall = await prisma.ball.findFirst({
    where: { matchId },
    orderBy: { seq: "desc" },
  });
  if (lastBall) lines.push(`Last ball: ${lastBall.description}`);
  return lines;
}

export async function recentBallLines(matchId: string, count: number): Promise<string[]> {
  const balls = await getPrisma().ball.findMany({
    where: { matchId },
    orderBy: { seq: "desc" },
    take: count,
  });
  return balls
    .reverse()
    .map((ball) => `Over ${ball.displayOver}, ball ${ball.ballInOver + 1}: ${ball.description}`);
}

export async function overLines(
  matchId: string,
  inningsNumber: number,
  overNumber: number,
): Promise<string[]> {
  const balls = await getPrisma().ball.findMany({
    where: { matchId, inningsNumber, overNumber },
    orderBy: { seq: "asc" },
  });
  if (balls.length === 0) return [];
  const total = balls.reduce((sum, ball) => sum + ball.runs + ball.extraRuns, 0);
  return [
    `Over ${overNumber + 1} (innings ${inningsNumber}): ${total} runs`,
    ...balls.map((ball) => ball.description),
  ];
}

export async function leaderboardLines(matchId: string): Promise<string[]> {
  const prisma = getPrisma();
  const totals = await prisma.prediction.groupBy({
    by: ["userId"],
    where: { matchId },
    _sum: { points: true },
  });
  if (totals.length === 0) return ["Leaderboard: no predictions yet"];
  const users = await prisma.user.findMany({
    where: { id: { in: totals.map((t) => t.userId) } },
    select: { id: true, username: true },
  });
  const usernameById = new Map(users.map((u) => [u.id, u.username]));
  const ranked = totals
    .map((t) => ({
      username: usernameById.get(t.userId) ?? "unknown",
      points: t._sum.points ?? 0,
    }))
    .sort((a, b) => b.points - a.points)
    .slice(0, 5)
    .map((entry, index) => `${index + 1}. ${entry.username}: ${entry.points} pts`);
  return ["Leaderboard (top 5):", ...ranked];
}
