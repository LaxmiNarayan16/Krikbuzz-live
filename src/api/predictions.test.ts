/**
 * Phase 5 — predictions + leaderboard integration tests.
 * Skips cleanly when PostgreSQL is unreachable.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Ball } from "@prisma/client";
import { PrismaClient } from "@prisma/client";
import { createApp } from "./app.js";
import { parseEnv } from "../config/env.js";
import { createLogger } from "../config/logger.js";
import { getJwtSecret, signToken } from "../lib/jwt.js";
import { getPrisma } from "../infrastructure/prisma.js";
import { scoreCompletedOver } from "../predictions/scoring.js";
import { createSimulationHooks } from "../simulation/hooks.js";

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
  console.warn("[predictions.test] PostgreSQL unreachable — skipping prediction tests.");
}

const env = parseEnv({ NODE_ENV: "test" });
const logger = createLogger(env);
const app = createApp({ env, logger });

const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const matchId = `pred${runId}`;
const userIds = { u1: `pa1${runId}`, u2: `pa2${runId}`, u3: `pa3${runId}` };
const tokens: Record<string, string> = {};

async function until(check: () => Promise<boolean>, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("condition not met in time");
}

beforeAll(async () => {
  if (!hasDb) return;
  const prisma2 = getPrisma();
  for (const [key, id] of Object.entries(userIds)) {
    const user = await prisma2.user.create({
      data: {
        id,
        email: `pred-${key}-${runId}@krikbuzz.test`,
        username: `pa${key.slice(1)}${runId}`,
        passwordHash: "x",
        role: "USER",
      },
    });
    tokens[key] = signToken(
      { sub: user.id, username: user.username, role: "USER" },
      getJwtSecret(),
    );
  }
  await prisma2.match.create({
    data: {
      id: matchId,
      title: "Prediction Test Match",
      teamA: "India",
      teamB: "Australia",
      status: "LIVE",
      innings: {
        create: [
          { number: 1, battingTeam: "India", bowlingTeam: "Australia", status: "IN_PROGRESS" },
          { number: 2, battingTeam: "Australia", bowlingTeam: "India" },
        ],
      },
    },
  });
});

afterAll(async () => {
  if (!hasDb) return;
  await prisma.match.delete({ where: { id: matchId } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { id: { in: Object.values(userIds) } } });
  await prisma.$disconnect();
});

async function createBall(
  seq: number,
  overNumber: number,
  ballInOver: number,
  runs: number,
  inningsNumber = 1,
): Promise<void> {
  await getPrisma().ball.create({
    data: {
      matchId,
      seq,
      inningsNumber,
      overNumber,
      ballInOver,
      displayOver: overNumber + 1,
      runs,
      batter: "S. Gill",
      bowler: "P. Cummins",
      description: `${runs} runs`,
    },
  });
}

describe.skipIf(!hasDb)("POST /api/matches/:id/predictions", () => {
  it("requires authentication (401)", async () => {
    const res = await request(app).post(`/api/matches/${matchId}/predictions`).send({
      innings: 1,
      over: 1,
      bucket: "0-5",
    });
    expect(res.status).toBe(401);
  });

  it("validates the payload with 400", async () => {
    const cases = [
      { innings: 1, over: 1, bucket: "7-9" }, // bad bucket
      { innings: 0, over: 1, bucket: "0-5" }, // innings out of range
      { innings: 3, over: 1, bucket: "0-5" },
      { innings: 1, over: 0, bucket: "0-5" }, // overs are 1-based
      { innings: 1, over: 21, bucket: "0-5" },
      { innings: 1, over: "2", bucket: "0-5" }, // must be a number
      { innings: 1, over: 1 }, // bucket missing
    ];
    for (const payload of cases) {
      const res = await request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set("Authorization", `Bearer ${tokens.u1}`)
        .send(payload);
      expect(res.status, JSON.stringify(payload)).toBe(400);
    }
  });

  it("404s for an unknown match", async () => {
    const res = await request(app)
      .post("/api/matches/no-such-match/predictions")
      .set("Authorization", `Bearer ${tokens.u1}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(res.status).toBe(404);
  });

  it("creates a prediction with points null (201)", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${tokens.u1}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(res.status).toBe(201);
    expect(res.body.prediction).toMatchObject({
      innings: 1,
      over: 1, // echoed 1-based
      bucket: "0-5",
      points: null,
      scoredAt: null,
    });

    // Stored 0-based to match Ball.overNumber
    const stored = await getPrisma().prediction.findFirstOrThrow({
      where: { userId: userIds.u1, matchId, inningsNumber: 1, overNumber: 0 },
    });
    expect(stored.bucket).toBe("ZERO_TO_FIVE");
    expect(stored.points).toBeNull();
  });

  it("rejects a duplicate prediction for the same over (409)", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${tokens.u1}`)
      .send({ innings: 1, over: 1, bucket: "6-10" });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already predicted/i);
  });

  it("allows the same over in the other innings and other users", async () => {
    const u1other = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${tokens.u1}`)
      .send({ innings: 2, over: 1, bucket: "6-10" });
    expect(u1other.status).toBe(201);

    const u2other = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${tokens.u2}`)
      .send({ innings: 2, over: 1, bucket: "0-5" });
    expect(u2other.status).toBe(201);
  });

  it("locks an over once its first delivery is bowled", async () => {
    // First ball of innings 1, over 2 (overNumber 1)
    await createBall(1, 1, 0, 4);

    const locked = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${tokens.u1}`)
      .send({ innings: 1, over: 2, bucket: "0-5" });
    expect(locked.status).toBe(409);
    expect(locked.body.error).toMatch(/locked/i);

    // Future overs are still open
    const future = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${tokens.u2}`)
      .send({ innings: 1, over: 3, bucket: "0-5" });
    expect(future.status).toBe(201);
  });
});

describe.skipIf(!hasDb)("prediction scoring (10/3/0, exactly once)", () => {
  it("scores via the simulator's post-commit hook with correct points", async () => {
    // u2 and u3 join innings 1 over 1 (still unlocked — no ball in overNumber 0)
    expect(
      (
        await request(app)
          .post(`/api/matches/${matchId}/predictions`)
          .set("Authorization", `Bearer ${tokens.u2}`)
          .send({ innings: 1, over: 1, bucket: "6-10" })
      ).status,
    ).toBe(201);
    expect(
      (
        await request(app)
          .post(`/api/matches/${matchId}/predictions`)
          .set("Authorization", `Bearer ${tokens.u3}`)
          .send({ innings: 1, over: 1, bucket: "11+" })
      ).status,
    ).toBe(201);

    // The over: 4 + 2 + 1 = 7 runs -> actual bucket 6-10.
    // The ball in over 2 (seq 1) must NOT count toward this over.
    await createBall(100, 0, 0, 4);
    await createBall(101, 0, 1, 2);
    await createBall(102, 0, 2, 1);

    // Fire the real post-commit hook (fire-and-forget) and wait for it.
    const hooks = createSimulationHooks(logger);
    expect(hooks.onBall).toBeTypeOf("function");
    const dummyBall = {
      id: "dummy",
      matchId,
      seq: 100,
      inningsNumber: 1,
      overNumber: 0,
      ballInOver: 2,
      runs: 1,
      extraType: null,
      extraRuns: 0,
      isWicket: false,
      wicketKind: null,
      batter: "S. Gill",
      bowler: "P. Cummins",
      description: "1 run",
      displayOver: 1,
      createdAt: new Date(),
    } as Ball;
    hooks.onBall?.({
      ball: dummyBall,
      matchId,
      overCompleted: { inningsNumber: 1, overNumber: 0 },
    });

    await until(async () => {
      const scored = await getPrisma().prediction.count({
        where: { matchId, inningsNumber: 1, overNumber: 0, points: { not: null } },
      });
      return scored === 3;
    });

    const points = await getPrisma().prediction.findMany({
      where: { matchId, inningsNumber: 1, overNumber: 0 },
      select: { userId: true, points: true },
    });
    const byUser = new Map(points.map((p) => [p.userId, p.points]));
    expect(byUser.get(userIds.u1)).toBe(3); // predicted 0-5, actual 7 (within 3)
    expect(byUser.get(userIds.u2)).toBe(10); // predicted 6-10, exact
    expect(byUser.get(userIds.u3)).toBe(0); // predicted 11+, actual 7 (4 away)
  });

  it("never scores the same prediction twice", async () => {
    const before = await getPrisma().prediction.findMany({
      where: { matchId, inningsNumber: 1, overNumber: 0 },
      orderBy: { userId: "asc" },
      select: { id: true, points: true, scoredAt: true },
    });

    const secondCall = await scoreCompletedOver(matchId, 1, 0);
    expect(secondCall).toBe(0);

    const after = await getPrisma().prediction.findMany({
      where: { matchId, inningsNumber: 1, overNumber: 0 },
      orderBy: { userId: "asc" },
      select: { id: true, points: true, scoredAt: true },
    });
    expect(after).toEqual(before);
  });

  it("returns 0 when the over has no balls", async () => {
    expect(await scoreCompletedOver(matchId, 2, 15)).toBe(0);
  });
});

describe.skipIf(!hasDb)("GET /api/matches/:id/leaderboard", () => {
  it("orders by points and includes counts", async () => {
    const res = await request(app).get(`/api/matches/${matchId}/leaderboard`);
    expect(res.status).toBe(200);
    expect(res.body.matchId).toBe(matchId);

    const entries = res.body.leaderboard as Array<{
      userId: string;
      username: string;
      points: number;
      scoredPredictions: number;
      totalPredictions: number;
    }>;
    expect(entries.map((e) => e.userId)).toEqual([userIds.u2, userIds.u1, userIds.u3]);
    expect(entries[0]?.points).toBe(10);
    expect(entries[1]?.points).toBe(3);
    expect(entries[2]?.points).toBe(0);

    expect(entries[1]).toMatchObject({ scoredPredictions: 1, totalPredictions: 2 });
    expect(entries[1]?.username).toBeTruthy();
  });

  it("404s for an unknown match", async () => {
    const res = await request(app).get("/api/matches/no-such-match/leaderboard");
    expect(res.status).toBe(404);
  });
});

describe.skipIf(!hasDb)("completed match guard", () => {
  it("rejects predictions once the match is COMPLETED", async () => {
    const prisma2 = getPrisma();
    await prisma2.match.update({ where: { id: matchId }, data: { status: "COMPLETED" } });
    try {
      const res = await request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set("Authorization", `Bearer ${tokens.u1}`)
        .send({ innings: 1, over: 5, bucket: "0-5" });
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/not accepting/i);
    } finally {
      await prisma2.match.update({ where: { id: matchId }, data: { status: "LIVE" } });
    }
  });
});
