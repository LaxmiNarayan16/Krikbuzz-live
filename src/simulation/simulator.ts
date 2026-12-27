/**
 * Demo match simulator.
 *
 * Guarantees:
 * - Appends >= 1 ball every `intervalMs` (default 3000ms) per match, forever.
 * - Runs in-process, independent of browser sessions (started at server boot).
 * - Single instance per match (module-level registry).
 * - Every ball is persisted (seq allocated transactionally via Match.lastSeq)
 *   BEFORE any broadcast hook runs — PostgreSQL is the source of truth.
 * - After a match completes it resets and loops: balls/innings/predictions are
 *   cleared while lastSeq keeps growing, so seq stays unique and increasing
 *   for the life of the process/database.
 */
import type { Prisma, Ball, ExtraType } from "@prisma/client";
import { getPrisma } from "../infrastructure/prisma.js";
import type { Logger } from "../config/logger.js";
import { generateDelivery, isInningsOver } from "./outcome.js";
import { squadFor } from "./squads.js";

type Tx = Prisma.TransactionClient;

export interface CommittedBall {
  ball: Ball;
  matchId: string;
  /** Set when this delivery completed an over (prediction scoring hook). */
  overCompleted: { inningsNumber: number; overNumber: number } | null;
}

export interface SimulatorHooks {
  /** Called AFTER the ball is committed — WebSocket fan-out goes here. */
  onBall?: (event: CommittedBall) => void;
  /** Called AFTER an innings finishes (all-out, 20 overs, or chase complete). */
  onInningsCompleted?: (event: {
    matchId: string;
    inningsNumber: number;
  }) => void | Promise<void>;
}

/** Result of one simulator tick, delivered post-commit. */
export interface TickOutcome {
  committed: CommittedBall | null;
  /** Set when an innings just finished in this tick. */
  inningsCompleted: number | null;
}

export interface SimulatorOptions {
  matchId: string;
  intervalMs?: number;
  logger: Logger;
  hooks?: SimulatorHooks;
}

export class MatchSimulator {
  readonly matchId: string;
  private readonly intervalMs: number;
  private readonly logger: Logger;
  private readonly hooks: SimulatorHooks;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private stopped = true;

  constructor(options: SimulatorOptions) {
    this.matchId = options.matchId;
    this.intervalMs = options.intervalMs ?? 3000;
    this.logger = options.logger;
    this.hooks = options.hooks ?? {};
  }

  get running(): boolean {
    return !this.stopped;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    // Self-scheduling loop: the next tick is queued only after the previous
    // one finishes, so writes never overlap for the same match.
    const schedule = (): void => {
      if (this.stopped) return;
      this.timer = setTimeout(() => {
        void this.runTick(schedule);
      }, this.intervalMs);
      this.timer.unref?.();
    };
    schedule();
    this.logger.info({ matchId: this.matchId, intervalMs: this.intervalMs }, "simulator started");
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.logger.info({ matchId: this.matchId }, "simulator stopped");
  }

  private async runTick(schedule: () => void): Promise<void> {
    if (this.ticking) {
      schedule();
      return;
    }
    this.ticking = true;
    try {
      await this.tick();
    } catch (error) {
      this.logger.error({ err: error, matchId: this.matchId }, "simulator tick failed");
    } finally {
      this.ticking = false;
      schedule();
    }
  }

  /** Appends exactly one delivery (or performs a match reset). Testable directly. */
  async tick(): Promise<TickOutcome | null> {
    const prisma = getPrisma();
    const outcome = await prisma.$transaction(async (tx): Promise<TickOutcome | null> => {
      let match = await tx.match.findUnique({
        where: { id: this.matchId },
        include: { innings: { orderBy: { number: "asc" } } },
      });
      if (!match) return null; // match deleted -> effectively stop

      if (match.status === "COMPLETED") {
        await resetMatch(tx, this.matchId);
        match = await tx.match.findUnique({
          where: { id: this.matchId },
          include: { innings: { orderBy: { number: "asc" } } },
        });
        if (!match) return null;
      }

      if (match.status === "UPCOMING") {
        match = await tx.match.update({
          where: { id: this.matchId },
          data: { status: "LIVE", startedAt: new Date() },
          include: { innings: { orderBy: { number: "asc" } } },
        });
      }

      const currentNumber = match.currentInningsNumber;
      let innings =
        match.innings.find((i) => i.number === currentNumber) ?? match.innings[0];
      if (!innings) return null;

      if (innings.status === "NOT_STARTED") {
        innings = await tx.innings.update({
          where: { id: innings.id },
          data: { status: "IN_PROGRESS" },
        });
      }

      let inningsCompleted: number | null = null;

      if (isInningsOver(innings)) {
        const transition = await completeInnings(tx, match.id, currentNumber);
        inningsCompleted = currentNumber;
        if (transition === "match-completed") {
          return { committed: null, inningsCompleted };
        }
        // innings 1 -> 2: refetch and continue appending the chase's first ball
        match = (await tx.match.findUnique({
          where: { id: this.matchId },
          include: { innings: { orderBy: { number: "asc" } } },
        }))!;
        const nextNumber = match.currentInningsNumber;
        innings =
          match.innings.find((i) => i.number === nextNumber) ?? match.innings[0];
        if (!innings) return { committed: null, inningsCompleted };
        if (innings.status === "NOT_STARTED") {
          innings = await tx.innings.update({
            where: { id: innings.id },
            data: { status: "IN_PROGRESS" },
          });
        }
      }

      const committed = await appendDelivery(tx, match.id, innings);
      return { committed, inningsCompleted };
    });

    if (!outcome) return null;

    // All hooks fire AFTER the transaction committed (persist-before-broadcast).
    if (outcome.inningsCompleted !== null) {
      void Promise.resolve(
        this.hooks.onInningsCompleted?.({
          matchId: this.matchId,
          inningsNumber: outcome.inningsCompleted,
        }),
      ).catch((error: unknown) => {
        this.logger.error({ err: error }, "onInningsCompleted hook failed");
      });
    }
    if (outcome.committed) {
      this.hooks.onBall?.(outcome.committed);
    }
    return outcome;
  }
}

// ---------------------------------------------------------------------------
// Transactional helpers
// ---------------------------------------------------------------------------

async function appendDelivery(
  tx: Tx,
  matchId: string,
  innings: {
    id: string;
    number: number;
    battingTeam: string;
    bowlingTeam: string;
    totalRuns: number;
    wickets: number;
    legalBalls: number;
    target: number | null;
  },
): Promise<CommittedBall | null> {
  const overNumber = Math.floor(innings.legalBalls / 6);
  const ballInOver = innings.legalBalls % 6;

  const batting = squadFor(innings.battingTeam);
  const bowling = squadFor(innings.bowlingTeam);

  // Deterministic, restart-safe picks: bowler rotates per over; striker
  // alternates with completed balls and changes on a wicket.
  const bowler =
    bowling.bowlers[overNumber % bowling.bowlers.length] ?? "X. Bowler";
  const batter =
    batting.batters[(Math.floor(innings.legalBalls / 2) + innings.wickets) % batting.batters.length] ??
    "A. Batter";

  const outcome = generateDelivery({
    legalBalls: innings.legalBalls,
    wickets: innings.wickets,
    totalRuns: innings.totalRuns,
    target: innings.target,
    batter,
    bowler,
  });

  const runsScored = outcome.runs + outcome.extraRuns;
  const nextLegalBalls = innings.legalBalls + (outcome.legal ? 1 : 0);

  // Atomic seq allocation: read-modify-write inside this transaction.
  const match = await tx.match.update({
    where: { id: matchId },
    data: { lastSeq: { increment: 1 } },
    select: { lastSeq: true },
  });

  const ball = await tx.ball.create({
    data: {
      matchId,
      seq: match.lastSeq,
      inningsNumber: innings.number,
      overNumber,
      ballInOver,
      runs: outcome.runs,
      extraType: (outcome.extraType as ExtraType | null) ?? null,
      extraRuns: outcome.extraRuns,
      isWicket: outcome.isWicket,
      wicketKind: outcome.wicketKind,
      batter,
      bowler,
      description: outcome.description,
      displayOver: overNumber + 1,
    },
  });

  await tx.innings.update({
    where: { id: innings.id },
    data: {
      totalRuns: { increment: runsScored },
      wickets: { increment: outcome.isWicket ? 1 : 0 },
      legalBalls: { increment: outcome.legal ? 1 : 0 },
      extras: { increment: outcome.extraRuns },
    },
  });

  const overCompleted = outcome.legal && nextLegalBalls % 6 === 0
    ? { inningsNumber: innings.number, overNumber }
    : null;

  return { ball, matchId, overCompleted };
}

async function completeInnings(
  tx: Tx,
  matchId: string,
  currentNumber: number,
): Promise<"innings-switched" | "match-completed"> {
  await tx.innings.update({
    where: { matchId_number: { matchId, number: currentNumber } },
    data: { status: "COMPLETED" },
  });

  if (currentNumber === 1) {
    const first = await tx.innings.findUniqueOrThrow({
      where: { matchId_number: { matchId, number: 1 } },
    });
    await tx.innings.update({
      where: { matchId_number: { matchId, number: 2 } },
      data: {
        status: "IN_PROGRESS",
        target: first.totalRuns + 1,
      },
    });
    await tx.match.update({
      where: { id: matchId },
      data: { currentInningsNumber: 2 },
    });
    return "innings-switched";
  }

  await tx.match.update({
    where: { id: matchId },
    data: { status: "COMPLETED", completedAt: new Date() },
  });
  return "match-completed";
}

/**
 * Resets a finished match for the next loop: clears deliveries, innings
 * totals and predictions/commentary, but NEVER resets lastSeq — seq stays
 * unique and strictly increasing for the life of the match row.
 */
async function resetMatch(tx: Tx, matchId: string): Promise<void> {
  await tx.ball.deleteMany({ where: { matchId } });
  await tx.prediction.deleteMany({ where: { matchId } });
  await tx.commentary.deleteMany({ where: { matchId } });
  await tx.innings.updateMany({
    where: { matchId },
    data: {
      status: "NOT_STARTED",
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      extras: 0,
      target: null,
    },
  });
  await tx.match.update({
    where: { id: matchId },
    data: { status: "UPCOMING", currentInningsNumber: 1, completedAt: null },
  });
}

// ---------------------------------------------------------------------------
// Registry — one simulator per match per process (single-instance deployment)
// ---------------------------------------------------------------------------

const simulators = new Map<string, MatchSimulator>();

export function getSimulator(
  matchId: string,
  logger: Logger,
  intervalMs?: number,
  hooks?: SimulatorHooks,
): MatchSimulator {
  let simulator = simulators.get(matchId);
  if (!simulator) {
    simulator = new MatchSimulator({ matchId, logger, intervalMs, hooks });
    simulators.set(matchId, simulator);
  }
  return simulator;
}

export function stopAllSimulators(): void {
  for (const simulator of simulators.values()) simulator.stop();
}
