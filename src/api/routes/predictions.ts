import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import type { Prediction } from "@prisma/client";
import { getPrisma } from "../../infrastructure/prisma.js";
import { HttpError } from "../http-error.js";
import { requireAuth } from "../middleware/auth.js";
import { parseBody, paramId } from "../validation.js";
import { BUCKET_LABELS, BUCKET_VALUES, labelToBucket } from "../../predictions/buckets.js";

export const predictionsRouter = Router();

const createSchema = z.object({
  // 1-based: fans think "over 3", the 3rd over of the innings.
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(20),
  bucket: z.enum(BUCKET_VALUES),
});

function serializePrediction(prediction: Prediction): Record<string, unknown> {
  return {
    id: prediction.id,
    innings: prediction.inningsNumber,
    over: prediction.overNumber + 1,
    bucket: BUCKET_LABELS[prediction.bucket],
    points: prediction.points,
    scoredAt: prediction.scoredAt?.toISOString() ?? null,
    createdAt: prediction.createdAt.toISOString(),
  };
}

// POST /api/matches/:id/predictions {innings, over, bucket}
// One prediction per user/innings/over (DB-enforced); locked once the
// over's first delivery is bowled.
predictionsRouter.post(
  "/matches/:id/predictions",
  requireAuth,
  async (req, res) => {
    const input = parseBody(createSchema, req.body);
    const matchId = paramId(req);
    const prisma = getPrisma();

    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true, status: true },
    });
    if (!match) throw new HttpError(404, `Match not found: ${matchId}`);
    if (match.status === "COMPLETED") {
      throw new HttpError(409, "Match is not accepting predictions");
    }

    const userId = req.user!.id;
    const inningsNumber = input.innings;
    const overNumber = input.over - 1; // stored 0-based, same as Ball.overNumber

    // Lock at the first delivery of the over: any existing ball in this
    // over (including wides/no-balls) means it has started.
    const overStarted = await prisma.ball.findFirst({
      where: { matchId, inningsNumber, overNumber },
      select: { id: true },
    });
    if (overStarted) {
      throw new HttpError(409, `Over ${input.over} has already started — predictions are locked`);
    }

    try {
      const prediction = await prisma.prediction.create({
        data: {
          userId,
          matchId,
          inningsNumber,
          overNumber,
          bucket: labelToBucket(input.bucket),
        },
      });
      res.status(201).json({ prediction: serializePrediction(prediction) });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new HttpError(409, "You have already predicted this over");
      }
      throw error;
    }
  },
);

// GET /api/matches/:id/leaderboard
predictionsRouter.get("/matches/:id/leaderboard", async (req, res) => {
  const matchId = paramId(req);
  const prisma = getPrisma();

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!match) throw new HttpError(404, `Match not found: ${matchId}`);

  const [totals, scoredCounts] = await Promise.all([
    prisma.prediction.groupBy({
      by: ["userId"],
      where: { matchId },
      _sum: { points: true },
      _count: { _all: true },
    }),
    prisma.prediction.groupBy({
      by: ["userId"],
      where: { matchId, points: { not: null } },
      _count: { _all: true },
    }),
  ]);

  const users = await prisma.user.findMany({
    where: { id: { in: totals.map((t) => t.userId) } },
    select: { id: true, username: true },
  });

  const usernameById = new Map(users.map((u) => [u.id, u.username]));
  const scoredById = new Map(scoredCounts.map((s) => [s.userId, s._count._all]));

  const leaderboard = totals
    .map((entry) => ({
      userId: entry.userId,
      username: usernameById.get(entry.userId) ?? "unknown",
      points: entry._sum.points ?? 0,
      scoredPredictions: scoredById.get(entry.userId) ?? 0,
      totalPredictions: entry._count._all,
    }))
    .sort(
      (a, b) =>
        b.points - a.points ||
        b.scoredPredictions - a.scoredPredictions ||
        a.username.localeCompare(b.username),
    );

  res.json({ matchId, leaderboard });
});
