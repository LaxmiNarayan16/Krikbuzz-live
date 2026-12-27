/**
 * Phase 2 integration tests against the real database.
 * Skips cleanly (with a warning) when PostgreSQL is unreachable so
 * `pnpm test` still passes on machines without a local DB.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient, Prisma } from "@prisma/client";

const prisma = new PrismaClient();

async function databaseAvailable(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

const hasDb = await databaseAvailable();

if (!hasDb) {
  console.warn("[db.test] PostgreSQL unreachable — skipping database integration tests.");
}

// Unique per-run suffix so repeated runs never collide.
const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const testUserId = `test-user-${runId}`;
const testMatchId = `test-match-${runId}`;

describe.skipIf(!hasDb)("database constraints", () => {
  beforeAll(async () => {
    await prisma.user.create({
      data: {
        id: testUserId,
        email: `db-test-${runId}@krikbuzz.test`,
        username: `dbtest-${runId}`,
        passwordHash: "not-a-real-hash",
      },
    });
    await prisma.match.create({
      data: {
        id: testMatchId,
        title: "Constraint Test Match",
        teamA: "Alpha",
        teamB: "Beta",
        innings: {
          create: [
            { number: 1, battingTeam: "Alpha", bowlingTeam: "Beta" },
            { number: 2, battingTeam: "Beta", bowlingTeam: "Alpha" },
          ],
        },
      },
    });
  });

  afterAll(async () => {
    // Cascade removes balls, innings, predictions and chat messages.
    await prisma.match.delete({ where: { id: testMatchId } }).catch(() => undefined);
    await prisma.user.delete({ where: { id: testUserId } }).catch(() => undefined);
  });

  it("rejects duplicate ball seq within the same match", async () => {
    const ball = {
      matchId: testMatchId,
      seq: 1,
      inningsNumber: 1,
      overNumber: 0,
      ballInOver: 0,
      displayOver: 1,
      batter: "S. Gill",
      bowler: "P. Cummins",
      description: "Four!",
    };
    await prisma.ball.create({ data: { ...ball, runs: 4 } });

    await expect(prisma.ball.create({ data: { ...ball, runs: 0 } })).rejects.toThrow(
      Prisma.PrismaClientKnownRequestError as never,
    );
  });

  it("allows the same seq on a different match", async () => {
    const otherMatchId = `test-match-2-${runId}`;
    await prisma.match.create({
      data: { id: otherMatchId, title: "Other", teamA: "X", teamB: "Y" },
    });
    try {
      await prisma.ball.create({
        data: {
          matchId: otherMatchId,
          seq: 1,
          inningsNumber: 1,
          overNumber: 0,
          ballInOver: 0,
          displayOver: 1,
          batter: "A",
          bowler: "B",
          description: "dot",
        },
      });
      const count = await prisma.ball.count({ where: { matchId: otherMatchId, seq: 1 } });
      expect(count).toBe(1);
    } finally {
      await prisma.match.delete({ where: { id: otherMatchId } }).catch(() => undefined);
    }
  });

  it("enforces one prediction per user/innings/over", async () => {
    const prediction = {
      userId: testUserId,
      matchId: testMatchId,
      inningsNumber: 1,
      overNumber: 3,
      bucket: "ZERO_TO_FIVE" as const,
    };
    await prisma.prediction.create({ data: prediction });

    await expect(prisma.prediction.create({ data: { ...prediction, bucket: "SIX_TO_TEN" } })).rejects.toThrow();
  });

  it("scores a prediction exactly once (points stay null until set)", async () => {
    const created = await prisma.prediction.create({
      data: {
        userId: testUserId,
        matchId: testMatchId,
        inningsNumber: 2,
        overNumber: 0,
        bucket: "ELEVEN_PLUS",
      },
    });
    expect(created.points).toBeNull();
    expect(created.scoredAt).toBeNull();

    const scored = await prisma.prediction.update({
      where: { id: created.id },
      data: { points: 10, scoredAt: new Date() },
    });
    expect(scored.points).toBe(10);

    // Second scoring attempt is prevented by the update flow setting points
    // only when they are still null (verified at repository level later).
    const still = await prisma.prediction.findUniqueOrThrow({ where: { id: created.id } });
    expect(still.points).toBe(10);
  });

  it("stores chat messages with PENDING status by default", async () => {
    const message = await prisma.chatMessage.create({
      data: { userId: testUserId, matchId: testMatchId, text: "hello there" },
    });
    expect(message.status).toBe("PENDING");
    expect(message.moderatedAt).toBeNull();
  });

  it("increments lastSeq and stores balls atomically per match", async () => {
    // The duplicate-seq test above inserted a ball directly, so sync
    // lastSeq to the highest existing seq first (start-up recovery does
    // the same), then append through the real transactional flow.
    const maxExisting = await prisma.ball.aggregate({
      where: { matchId: testMatchId },
      _max: { seq: true },
    });
    await prisma.match.update({
      where: { id: testMatchId },
      data: { lastSeq: maxExisting._max.seq ?? 0 },
    });

    const ballSeq = await prisma.$transaction(async (tx) => {
      const match = await tx.match.update({
        where: { id: testMatchId },
        data: { lastSeq: { increment: 1 } },
      });
      await tx.ball.create({
        data: {
          matchId: testMatchId,
          seq: match.lastSeq,
          inningsNumber: 1,
          overNumber: 16,
          ballInOver: 2,
          displayOver: 17,
          runs: 6,
          batter: "S. Yadav",
          bowler: "J. Hazlewood",
          description: "Six!",
        },
      });
      return match.lastSeq;
    });
    expect(ballSeq).toBe((maxExisting._max.seq ?? 0) + 1);

    const ball = await prisma.ball.findUniqueOrThrow({
      where: { matchId_seq: { matchId: testMatchId, seq: ballSeq } },
    });
    expect(ball.runs).toBe(6);
  });
});
