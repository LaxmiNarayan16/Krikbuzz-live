/**
 * Phase 4 — matches API + simulator integration tests.
 * Skips cleanly when PostgreSQL is unreachable.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { createApp } from "./app.js";
import { parseEnv } from "../config/env.js";
import { createLogger } from "../config/logger.js";
import { getJwtSecret, signToken } from "../lib/jwt.js";
import { getSimulator, MatchSimulator } from "../simulation/simulator.js";
import { getPrisma } from "../infrastructure/prisma.js";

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
  console.warn("[matches.test] PostgreSQL unreachable — skipping matches integration tests.");
}

const env = parseEnv({ NODE_ENV: "test" });
const logger = createLogger(env);
const app = createApp({ env, logger });

const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const testMatchId = `simtest${runId}`;
const adminUserId = `adm${runId}`;
const fanUserId = `fan${runId}`;
let adminToken = "";
let fanToken = "";

beforeAll(async () => {
  if (!hasDb) return;
  const prisma2 = getPrisma();
  const admin = await prisma2.user.create({
    data: {
      id: adminUserId,
      email: `simadm-${runId}@krikbuzz.test`,
      username: `adm${runId}`,
      passwordHash: "x",
      role: "ADMIN",
    },
  });
  const fan = await prisma2.user.create({
    data: {
      id: fanUserId,
      email: `simfan-${runId}@krikbuzz.test`,
      username: `fan${runId}`,
      passwordHash: "x",
      role: "USER",
    },
  });
  adminToken = signToken(
    { sub: admin.id, username: admin.username, role: "ADMIN" },
    getJwtSecret(),
  );
  fanToken = signToken({ sub: fan.id, username: fan.username, role: "USER" }, getJwtSecret());

  await prisma2.match.create({
    data: {
      id: testMatchId,
      title: "Simulator Test Match",
      teamA: "India",
      teamB: "Australia",
      innings: {
        create: [
          { number: 1, battingTeam: "India", bowlingTeam: "Australia" },
          { number: 2, battingTeam: "Australia", bowlingTeam: "India" },
        ],
      },
    },
  });
});

afterAll(async () => {
  if (!hasDb) return;
  getSimulator(testMatchId, logger).stop();
  await prisma.match.delete({ where: { id: testMatchId } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { id: { in: [adminUserId, fanUserId] } } });
  await prisma.$disconnect();
});

describe.skipIf(!hasDb)("GET /api/matches", () => {
  it("lists matches including the seeded demo match", async () => {
    const res = await request(app).get("/api/matches");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.matches)).toBe(true);

    const demo = res.body.matches.find((m: { id: string }) => m.id === "demo");
    expect(demo).toBeTruthy();
    expect(demo).toMatchObject({
      id: "demo",
      status: expect.stringMatching(/^(UPCOMING|LIVE|COMPLETED)$/),
      currentInningsNumber: expect.any(Number),
      lastSeq: expect.any(Number),
    });
    expect(demo.innings).toHaveLength(2);
    expect(demo.innings[0]).toMatchObject({
      number: 1,
      battingTeam: expect.any(String),
      bowlingTeam: expect.any(String),
      totalRuns: expect.any(Number),
      wickets: expect.any(Number),
      legalBalls: expect.any(Number),
    });
    expect(demo).not.toHaveProperty("passwordHash");
  });
});

describe.skipIf(!hasDb)("GET /api/matches/:id", () => {
  it("returns a single match", async () => {
    const res = await request(app).get(`/api/matches/${testMatchId}`);
    expect(res.status).toBe(200);
    expect(res.body.match.id).toBe(testMatchId);
    expect(res.body.match.innings).toHaveLength(2);
  });

  it("404s for an unknown match", async () => {
    const res = await request(app).get("/api/matches/no-such-match");
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });
});

describe.skipIf(!hasDb)("GET /api/matches/:id/balls", () => {
  it("404s for an unknown match", async () => {
    const res = await request(app).get("/api/matches/no-such-match/balls");
    expect(res.status).toBe(404);
  });

  it("rejects a non-integer or negative since with 400", async () => {
    expect((await request(app).get(`/api/matches/${testMatchId}/balls?since=abc`)).status).toBe(400);
    expect((await request(app).get(`/api/matches/${testMatchId}/balls?since=-1`)).status).toBe(400);
    expect((await request(app).get(`/api/matches/${testMatchId}/balls?since=1.5`)).status).toBe(400);
  });

  it("returns an empty page for a fresh match (since defaults to 0)", async () => {
    const res = await request(app).get(`/api/matches/${testMatchId}/balls`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      matchId: testMatchId,
      since: 0,
      balls: [],
      hasMore: false,
      lastSeq: 0,
    });
  });

  it("replays only balls with seq > since, in ascending order", async () => {
    const prisma2 = getPrisma();
    for (let seq = 1; seq <= 3; seq++) {
      await prisma2.ball.create({
        data: {
          matchId: testMatchId,
          seq,
          inningsNumber: 1,
          overNumber: seq - 1,
          ballInOver: 0,
          displayOver: seq,
          runs: 1,
          batter: "S. Gill",
          bowler: "P. Cummins",
          description: "1 run",
        },
      });
      await prisma2.match.update({
        where: { id: testMatchId },
        data: { lastSeq: seq },
      });
    }

    const res = await request(app).get(`/api/matches/${testMatchId}/balls?since=1`);
    expect(res.status).toBe(200);
    expect(res.body.balls.map((b: { seq: number }) => b.seq)).toEqual([2, 3]);
    expect(res.body.hasMore).toBe(false);
    expect(res.body.lastSeq).toBe(3);
  });

  it("caps pages at 500 balls and reports hasMore", async () => {
    const prisma2 = getPrisma();
    // 501 additional balls (seqs 10..510) -> page 1 must be exactly 500.
    const rows = Array.from({ length: 501 }, (_, i) => ({
      matchId: testMatchId,
      seq: 10 + i,
      inningsNumber: 1,
      overNumber: 0,
      ballInOver: 0,
      displayOver: 1,
      runs: 0,
      batter: "S. Gill",
      bowler: "P. Cummins",
      description: "dot ball",
    }));
    await prisma2.ball.createMany({ data: rows });
    await prisma2.match.update({ where: { id: testMatchId }, data: { lastSeq: 510 } });

    const page1 = await request(app).get(`/api/matches/${testMatchId}/balls?since=0`);
    expect(page1.body.balls).toHaveLength(500);
    expect(page1.body.hasMore).toBe(true);

    const lastSeqOfPage1 = page1.body.balls[499].seq as number;
    const page2 = await request(app).get(
      `/api/matches/${testMatchId}/balls?since=${lastSeqOfPage1}`,
    );
    expect(page2.body.balls.length).toBeLessThan(500);
    expect(page2.body.hasMore).toBe(false);
    expect(page2.body.balls[0].seq).toBeGreaterThan(lastSeqOfPage1);
  });
});

describe.skipIf(!hasDb)("POST /api/matches/:id/simulate", () => {
  it("rejects anonymous access with 401", async () => {
    const res = await request(app).post(`/api/matches/${testMatchId}/simulate`);
    expect(res.status).toBe(401);
  });

  it("rejects non-admin users with 403", async () => {
    const res = await request(app)
      .post(`/api/matches/${testMatchId}/simulate`)
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ action: "start" });
    expect(res.status).toBe(403);
  });

  it("404s for an unknown match", async () => {
    const res = await request(app)
      .post("/api/matches/no-such-match/simulate")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });

  it("starts and stops the simulator under an admin token", async () => {
    const start = await request(app)
      .post(`/api/matches/${testMatchId}/simulate`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ action: "start" });
    expect(start.status).toBe(200);
    expect(start.body).toEqual({ matchId: testMatchId, action: "start", running: true });

    const stop = await request(app)
      .post(`/api/matches/${testMatchId}/simulate`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ action: "stop" });
    expect(stop.status).toBe(200);
    expect(stop.body.running).toBe(false);
  });

  it("appends a persisted ball with an increasing seq on tick", async () => {
    const simulator = getSimulator(testMatchId, logger);
    const before = await getPrisma().match.findUniqueOrThrow({
      where: { id: testMatchId },
      select: { lastSeq: true },
    });
    const inningsBefore = await getPrisma().innings.findUniqueOrThrow({
      where: { matchId_number: { matchId: testMatchId, number: 1 } },
    });

    const tick = await simulator.tick();
    expect(tick).not.toBeNull();
    const committed = tick!.committed;
    expect(committed).not.toBeNull();
    expect(committed!.ball.seq).toBe(before.lastSeq + 1);

    // Persisted: the ball exists in PostgreSQL with the same seq.
    const stored = await getPrisma().ball.findUniqueOrThrow({
      where: { id: committed!.ball.id },
    });
    expect(stored.seq).toBe(committed!.ball.seq);

    // Innings totals advanced in the same transaction as the ball insert.
    const innings = await getPrisma().innings.findUniqueOrThrow({
      where: { matchId_number: { matchId: testMatchId, number: 1 } },
    });
    expect(innings.legalBalls).toBeGreaterThanOrEqual(inningsBefore.legalBalls);
    expect(innings.totalRuns).toBeGreaterThanOrEqual(inningsBefore.totalRuns);
    expect(innings.extras).toBeGreaterThanOrEqual(inningsBefore.extras);

    // Match flipped to LIVE on the first delivery.
    expect(["LIVE", "COMPLETED"]).toContain(
      (await getPrisma().match.findUniqueOrThrow({ where: { id: testMatchId } })).status,
    );
  });

  it("broadcasts only after the ball is committed (persist-before-broadcast)", async () => {
    const seen: { seq: number; persistedWhenFired: Promise<boolean>[] } = {
      seq: -1,
      persistedWhenFired: [],
    };
    const simulator = new MatchSimulator({
      matchId: testMatchId,
      logger,
      hooks: {
        onBall: (event) => {
          seen.seq = event.ball.seq;
          seen.persistedWhenFired.push(
            getPrisma()
              .ball.findUnique({ where: { id: event.ball.id } })
              .then((row) => row !== null),
          );
        },
      },
    });

    const tick = await simulator.tick();
    expect(tick).not.toBeNull();
    const committed = tick!.committed;
    expect(committed).not.toBeNull();
    expect(seen.seq).toBe(committed!.ball.seq);
    expect(seen.persistedWhenFired.length).toBe(1);

    // When the hook fired, the row was already readable in PostgreSQL.
    await expect(seen.persistedWhenFired[0]).resolves.toBe(true);
  });
});
