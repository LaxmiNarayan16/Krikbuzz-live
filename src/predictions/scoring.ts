/**
 * Scores predictions for a completed over.
 *
 * Called from the simulator's post-commit hook (and directly in tests).
 * Idempotent: a prediction is only ever scored while `points IS NULL`,
 * enforced with a conditional update so concurrent/repeated calls can
 * never score twice.
 */
import { getPrisma } from "../infrastructure/prisma.js";
import { pointsFor } from "./buckets.js";

/**
 * Scores every not-yet-scored prediction for the given over.
 * @returns number of predictions scored by this call (0 if already scored).
 */
export async function scoreCompletedOver(
  matchId: string,
  inningsNumber: number,
  overNumber: number,
): Promise<number> {
  const prisma = getPrisma();

  const balls = await prisma.ball.findMany({
    where: { matchId, inningsNumber, overNumber },
    select: { runs: true, extraRuns: true },
  });
  if (balls.length === 0) return 0;

  // Total runs scored by the batting side in this over (incl. extras).
  const totalRuns = balls.reduce((sum, ball) => sum + ball.runs + ball.extraRuns, 0);

  const pending = await prisma.prediction.findMany({
    where: { matchId, inningsNumber, overNumber, points: null },
    select: { id: true, bucket: true },
  });

  let scored = 0;
  for (const prediction of pending) {
    const points = pointsFor(prediction.bucket, totalRuns);
    // Conditional update: only ever transitions points null -> value.
    const result = await prisma.prediction.updateMany({
      where: { id: prediction.id, points: null },
      data: { points, scoredAt: new Date() },
    });
    if (result.count === 1) {
      scored += 1;
    }
  }

  return scored;
}

export async function totalRunsInOver(
  matchId: string,
  inningsNumber: number,
  overNumber: number,
): Promise<number | null> {
  const balls = await getPrisma().ball.findMany({
    where: { matchId, inningsNumber, overNumber },
    select: { runs: true, extraRuns: true },
  });
  if (balls.length === 0) return null;
  return balls.reduce((sum, ball) => sum + ball.runs + ball.extraRuns, 0);
}
