import { Router, type Request } from "express";
import { z } from "zod";
import type { Ball, Innings, Match } from "@prisma/client";
import { getPrisma } from "../../infrastructure/prisma.js";
import { HttpError } from "../http-error.js";
import { requireAuth, requireAdmin } from "../middleware/auth.js";
import { getSimulator } from "../../simulation/simulator.js";
import type { Logger } from "../../config/logger.js";

export function createMatchesRouter(logger: Logger): Router {
  const router = Router();

  const sinceSchema = z.object({
    since: z.coerce.number().int().min(0).default(0),
  });

  const simulateSchema = z
    .object({
      action: z.enum(["start", "stop"]).default("start"),
    })
    .default({ action: "start" });

  const MAX_BALLS_PER_REQUEST = 500;

  /** Express 5 param typing can be string | string[] — normalize to string. */
  function paramId(req: Request): string {
    const raw = req.params.id;
    return Array.isArray(raw) ? (raw[0] ?? "") : String(raw ?? "");
  }

  function serializeInnings(innings: Innings): Record<string, unknown> {
    return {
      number: innings.number,
      battingTeam: innings.battingTeam,
      bowlingTeam: innings.bowlingTeam,
      status: innings.status,
      totalRuns: innings.totalRuns,
      wickets: innings.wickets,
      legalBalls: innings.legalBalls,
      extras: innings.extras,
      target: innings.target,
    };
  }

  function serializeMatch(match: Match & { innings: Innings[] }): Record<string, unknown> {
    return {
      id: match.id,
      title: match.title,
      teamA: match.teamA,
      teamB: match.teamB,
      venue: match.venue,
      status: match.status,
      currentInningsNumber: match.currentInningsNumber,
      lastSeq: match.lastSeq,
      startedAt: match.startedAt?.toISOString() ?? null,
      completedAt: match.completedAt?.toISOString() ?? null,
      innings: match.innings.map(serializeInnings),
    };
  }

  function serializeBall(ball: Ball): Record<string, unknown> {
    return {
      seq: ball.seq,
      inningsNumber: ball.inningsNumber,
      overNumber: ball.overNumber,
      displayOver: ball.displayOver,
      ballInOver: ball.ballInOver,
      runs: ball.runs,
      extraType: ball.extraType,
      extraRuns: ball.extraRuns,
      isWicket: ball.isWicket,
      wicketKind: ball.wicketKind,
      batter: ball.batter,
      bowler: ball.bowler,
      description: ball.description,
      createdAt: ball.createdAt.toISOString(),
    };
  }

  async function loadMatch(id: string): Promise<Match & { innings: Innings[] }> {
    const match = await getPrisma().match.findUnique({
      where: { id },
      include: { innings: { orderBy: { number: "asc" } } },
    });
    if (!match) throw new HttpError(404, `Match not found: ${id}`);
    return match;
  }

  // GET /api/matches -> { matches: [...] }
  router.get("/matches", async (_req, res) => {
    const matches = await getPrisma().match.findMany({
      include: { innings: { orderBy: { number: "asc" } } },
      orderBy: { createdAt: "asc" },
    });
    res.json({ matches: matches.map(serializeMatch) });
  });

  // GET /api/matches/:id -> { match: {...} }
  router.get("/matches/:id", async (req, res) => {
    const match = await loadMatch(paramId(req));
    res.json({ match: serializeMatch(match) });
  });

  // GET /api/matches/:id/balls?since=<seq> -> replay + live catch-up
  router.get("/matches/:id/balls", async (req, res) => {
    const parsed = sinceSchema.safeParse(req.query);
    if (!parsed.success) {
      throw new HttpError(400, "since must be a non-negative integer");
    }
    const since = parsed.data.since;
    const matchId = paramId(req);
    await loadMatch(matchId); // 404 for unknown matches

    const prisma = getPrisma();
    // Fetch one extra row to know whether more pages exist.
    const rows = await prisma.ball.findMany({
      where: { matchId, seq: { gt: since } },
      orderBy: { seq: "asc" },
      take: MAX_BALLS_PER_REQUEST + 1,
    });
    const hasMore = rows.length > MAX_BALLS_PER_REQUEST;
    const balls = rows.slice(0, MAX_BALLS_PER_REQUEST);

    const current = await prisma.match.findUniqueOrThrow({
      where: { id: matchId },
      select: { lastSeq: true },
    });

    res.json({
      matchId,
      since,
      balls: balls.map(serializeBall),
      hasMore,
      lastSeq: current.lastSeq,
    });
  });

  // POST /api/matches/:id/simulate -> admin-only simulator control
  router.post("/matches/:id/simulate", requireAuth, requireAdmin, async (req, res) => {
    const parsed = simulateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new HttpError(400, "action must be 'start' or 'stop'");
    }
    const matchId = paramId(req);
    await loadMatch(matchId); // 404 for unknown matches

    const simulator = getSimulator(matchId, logger);
    if (parsed.data.action === "start") {
      simulator.start();
    } else {
      simulator.stop();
    }

    res.json({
      matchId,
      action: parsed.data.action,
      running: simulator.running,
    });
  });

  return router;
}
