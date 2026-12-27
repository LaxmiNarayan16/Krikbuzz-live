/**
 * Phase 7 — AI features integration tests (Ask-the-Match, commentary feed,
 * innings summaries, simulator hooks).
 *
 * The test process never loads .env, so no AI provider key is present:
 * answers come from the verified fact fallback, ball commentary is skipped
 * entirely and summaries use the fact-based path. No test makes a network
 * call to Gemini/OpenAI. DB tests skip when PostgreSQL is unreachable.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { PrismaClient, type Ball } from "@prisma/client";
import { createApp } from "./app.js";
import { parseEnv } from "../config/env.js";
import { createLogger } from "../config/logger.js";
import { getPrisma, closePrisma } from "../infrastructure/prisma.js";
import { generateBallCommentary, generateInningsSummary } from "../ai/commentary.js";
import { MatchSimulator } from "../simulation/simulator.js";
import { createSimulationHooks } from "../simulation/hooks.js";

const prisma = new PrismaClient();

// Prisma Client loads .env into process.env on construction (dotenv), which
// would re-inject GEMINI_API_KEY after any delete. Setting the keys to an
// empty string is stable: dotenv never overrides existing values, and
// hasAiKey() treats "" as "no provider" — guaranteeing the keyless path.
// The Neon AI Gateway vars are blanked the same way (they live in .env too).
process.env.OPENAI_API_KEY = "";
process.env.GEMINI_API_KEY = "";
process.env.NEON_AI_GATEWAY_BASE_URL = "";
process.env.NEON_AI_GATEWAY_TOKEN = "";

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
  console.warn("[ai.test] PostgreSQL unreachable — skipping AI tests.");
}

const env = parseEnv({ NODE_ENV: "test" });
const logger = createLogger(env);
const app = createApp({ env, logger });

const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const matchId = `ai${runId}`;
const hookMatchId = `hk${runId}`;
const usernames = { top: `top${runId}`, second: `snd${runId}` };

const LAST_BALL_DESCRIPTION = "FOUR!";

/** Per-over runs so over 3 (0-based 2) totals exactly 17. */
const OVER_RUNS: number[][] = [
  [1, 0, 4, 0, 2, 1], // over 1 -> 8
  [0, 6, 0, 1, 0, 2], // over 2 -> 9
  [4, 0, 6, 2, 1, 4], // over 3 -> 17
];

function describeBall(runs: number): string {
  if (runs === 6) return "SIX!";
  if (runs === 4) return LAST_BALL_DESCRIPTION;
  if (runs === 0) return "dot ball";
  return `${runs} run${runs > 1 ? "s" : ""}`;
}

let commentaryCreatedAt: Date;

beforeAll(async () => {
  if (!hasDb) return;
  const db = getPrisma();

  const topUser = await db.user.create({
    data: {
      email: `ai-top-${runId}@krikbuzz.test`,
      username: usernames.top,
      passwordHash: "x",
      role: "USER",
    },
  });
  await db.user.create({
    data: {
      email: `ai-second-${runId}@krikbuzz.test`,
      username: usernames.second,
      passwordHash: "x",
      role: "USER",
    },
  });

  await db.match.create({
    data: {
      id: matchId,
      title: "AI Test Match",
      teamA: "India",
      teamB: "Australia",
      status: "LIVE",
      currentInningsNumber: 1,
      lastSeq: 18,
      innings: {
        create: [
          {
            number: 1,
            battingTeam: "India",
            bowlingTeam: "Australia",
            status: "IN_PROGRESS",
            totalRuns: 34,
            wickets: 1,
            legalBalls: 18,
          },
          { number: 2, battingTeam: "Australia", bowlingTeam: "India" },
        ],
      },
    },
  });

  // 18 seeded deliveries across three overs (all legal, all by the same
  // batter/bowler so fact aggregation is easy to assert).
  let seq = 0;
  for (let over = 0; over < OVER_RUNS.length; over++) {
    const runsList = OVER_RUNS[over] ?? [];
    for (let ball = 0; ball < runsList.length; ball++) {
      seq += 1;
      const runs = runsList[ball] ?? 0;
      await db.ball.create({
        data: {
          matchId,
          seq,
          inningsNumber: 1,
          overNumber: over,
          ballInOver: ball,
          runs,
          isWicket: seq === 4,
          wicketKind: seq === 4 ? "bowled" : null,
          batter: "S. Gill",
          bowler: "P. Cummins",
          description: seq === 4 ? "bowled!" : describeBall(runs),
          displayOver: over + 1,
        },
      });
    }
  }

  // Leaderboard: top user has 13 points, second user 3.
  await db.prediction.createMany({
    data: [
      {
        userId: topUser.id,
        matchId,
        inningsNumber: 1,
        overNumber: 0,
        bucket: "ZERO_TO_FIVE",
        points: 10,
        scoredAt: new Date(),
      },
      {
        userId: topUser.id,
        matchId,
        inningsNumber: 1,
        overNumber: 1,
        bucket: "ELEVEN_PLUS",
        points: 3,
        scoredAt: new Date(),
      },
      {
        userId: topUser.id,
        matchId,
        inningsNumber: 1,
        overNumber: 2,
        bucket: "SIX_TO_TEN",
        points: 0,
        scoredAt: new Date(),
      },
    ],
  });

  // Commentary rows with distinct timestamps for the `after` filter test.
  commentaryCreatedAt = new Date(Date.now() - 60_000);
  await db.commentary.create({
    data: {
      matchId,
      kind: "BALL",
      ballSeq: 10,
      text: "Commentary for ball 10",
      createdAt: commentaryCreatedAt,
    },
  });
  await db.commentary.create({
    data: {
      matchId,
      kind: "INNINGS_SUMMARY",
      inningsNumber: 1,
      text: "India finished the third over on 34/1.",
      highlights: ["S. Gill 34 (18 balls)", "P. Cummins 1/34", "India 34/1 in 3.0 ov"],
      createdAt: new Date(commentaryCreatedAt.getTime() + 60_000),
    },
  });

  // Hook wiring match: innings 1 already at 20 overs so the next tick
  // completes it and fires onInningsCompleted.
  await db.match.create({
    data: {
      id: hookMatchId,
      title: "Hook Test Match",
      teamA: "India",
      teamB: "Australia",
      status: "LIVE",
      currentInningsNumber: 1,
      lastSeq: 0,
      innings: {
        create: [
          {
            number: 1,
            battingTeam: "India",
            bowlingTeam: "Australia",
            status: "IN_PROGRESS",
            totalRuns: 120,
            wickets: 4,
            legalBalls: 120,
          },
          { number: 2, battingTeam: "Australia", bowlingTeam: "India" },
        ],
      },
    },
  });
});

afterAll(async () => {
  if (hasDb) {
    await prisma.match
      .deleteMany({ where: { id: { in: [matchId, hookMatchId] } } })
      .catch(() => undefined);
    await prisma.user.deleteMany({ where: { username: { in: Object.values(usernames) } } });
    await closePrisma();
  }
});

async function waitFor<T>(
  query: () => Promise<T | null>,
  timeoutMs = 5000,
): Promise<T | null> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await query();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return null;
}

// ---------------------------------------------------------------------------
// POST /api/matches/:id/ask
// ---------------------------------------------------------------------------

describe.skipIf(!hasDb)("POST /api/matches/:id/ask", () => {
  it("validates the question with 400", async () => {
    expect((await request(app).post(`/api/matches/${matchId}/ask`).send({})).status).toBe(400);
    expect(
      (await request(app).post(`/api/matches/${matchId}/ask`).send({ question: "" })).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post(`/api/matches/${matchId}/ask`)
          .send({ question: "x".repeat(301) })
      ).status,
    ).toBe(400);
  });

  it("404s for an unknown match", async () => {
    const res = await request(app)
      .post("/api/matches/no-such-match/ask")
      .send({ question: "What is the score?" });
    expect(res.status).toBe(404);
  });

  it("answers the score question from verified innings facts", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .send({ question: "What is the score right now?" });
    expect(res.status).toBe(200);
    expect(typeof res.body.answer).toBe("string");
    // Grounded numbers: India 34/1 in 3.0 ov (7.4-style: 18 balls -> 3.0)
    expect(res.body.answer).toContain("34/1");
    expect(res.body.answer).toContain("India");
  });

  it("answers the top-scorer question from aggregated batting facts", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .send({ question: "Who is the top scorer?" });
    expect(res.status).toBe(200);
    expect(res.body.answer).toContain("S. Gill");
    expect(res.body.answer).toContain("34");
  });

  it("answers an over question from that over's deliveries", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .send({ question: "How many runs were scored in over 3?" });
    expect(res.status).toBe(200);
    expect(res.body.answer).toContain("17 runs");
  });

  it("answers a recent-plays question from the ball feed", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .send({ question: "What happened on the last ball?" });
    expect(res.status).toBe(200);
    expect(res.body.answer).toContain(LAST_BALL_DESCRIPTION);
  });

  it("answers the leaderboard question with real usernames and points", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .send({ question: "Who is top of the leaderboard?" });
    expect(res.status).toBe(200);
    expect(res.body.answer).toContain(usernames.top);
    expect(res.body.answer).toContain("13 pts");
  });
});

// ---------------------------------------------------------------------------
// GET /api/matches/:id/commentary
// ---------------------------------------------------------------------------

describe.skipIf(!hasDb)("GET /api/matches/:id/commentary", () => {
  it("returns rows oldest-first with serialized fields", async () => {
    const res = await request(app).get(`/api/matches/${matchId}/commentary`);
    expect(res.status).toBe(200);
    expect(res.body.matchId).toBe(matchId);
    expect(res.body.commentary).toHaveLength(2);

    const [first, second] = res.body.commentary;
    expect(first.kind).toBe("BALL");
    expect(first.ballSeq).toBe(10);
    expect(first.text).toBe("Commentary for ball 10");
    expect(second.kind).toBe("INNINGS_SUMMARY");
    expect(second.inningsNumber).toBe(1);
    expect(second.highlights).toHaveLength(3);

    const times = res.body.commentary.map((row: { createdAt: string }) => row.createdAt);
    expect([...times].sort()).toEqual(times);
  });

  it("filters by kind", async () => {
    const ball = await request(app).get(`/api/matches/${matchId}/commentary?kind=BALL`);
    expect(ball.status).toBe(200);
    expect(ball.body.commentary).toHaveLength(1);
    expect(ball.body.commentary[0].kind).toBe("BALL");

    const summaries = await request(app).get(
      `/api/matches/${matchId}/commentary?kind=INNINGS_SUMMARY`,
    );
    expect(summaries.status).toBe(200);
    expect(summaries.body.commentary).toHaveLength(1);
    expect(summaries.body.commentary[0].kind).toBe("INNINGS_SUMMARY");
  });

  it("filters by after", async () => {
    const cutoff = new Date(commentaryCreatedAt.getTime() + 30_000).toISOString();
    const res = await request(app).get(
      `/api/matches/${matchId}/commentary?after=${encodeURIComponent(cutoff)}`,
    );
    expect(res.status).toBe(200);
    expect(res.body.commentary).toHaveLength(1);
    expect(res.body.commentary[0].kind).toBe("INNINGS_SUMMARY");
  });

  it("rejects invalid query params with 400", async () => {
    expect((await request(app).get(`/api/matches/${matchId}/commentary?limit=0`)).status).toBe(400);
    expect(
      (await request(app).get(`/api/matches/${matchId}/commentary?kind=WEIRD`)).status,
    ).toBe(400);
    expect(
      (await request(app).get(`/api/matches/${matchId}/commentary?after=yesterday`)).status,
    ).toBe(400);
  });

  it("404s for an unknown match", async () => {
    const res = await request(app).get("/api/matches/no-such-match/commentary");
    expect(res.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// Generation paths (keyless: summaries fall back to facts, ball
// commentary is skipped entirely — never fabricated)
// ---------------------------------------------------------------------------

describe.skipIf(!hasDb)("AI generation without a provider key", () => {
  it("creates an innings summary with exactly 3 highlights, then updates it", async () => {
    const db = getPrisma();

    await generateInningsSummary(matchId, 2, logger);

    const created = await db.commentary.findMany({
      where: { matchId, kind: "INNINGS_SUMMARY", inningsNumber: 2 },
    });
    expect(created).toHaveLength(1);
    expect(created[0]!.highlights).toHaveLength(3);
    expect(created[0]!.text.length).toBeGreaterThan(0);
    // Grounded in the real innings line (Australia 0/0 in 0.0 ov).
    expect(created[0]!.text).toContain("Australia");

    // Second run updates the same row instead of duplicating it.
    await generateInningsSummary(matchId, 2, logger);
    const afterSecond = await db.commentary.findMany({
      where: { matchId, kind: "INNINGS_SUMMARY", inningsNumber: 2 },
    });
    expect(afterSecond).toHaveLength(1);
    expect(afterSecond[0]!.id).toBe(created[0]!.id);
  });

  it("creates no ball commentary when no AI key is configured", async () => {
    const db = getPrisma();
    const ball = (await db.ball.findFirstOrThrow({
      where: { matchId, seq: 15 }, // SIX! -> notable, but no key -> no row
    })) as Ball;

    await generateBallCommentary(matchId, ball, logger);

    const rows = await db.commentary.findMany({
      where: { matchId, kind: "BALL", ballSeq: 15 },
    });
    expect(rows).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Simulator hook wiring: innings completion -> summary generation
// ---------------------------------------------------------------------------

describe.skipIf(!hasDb)("simulation hooks", () => {
  it("fires onInningsCompleted after the commit and generates a summary", async () => {
    const db = getPrisma();
    const simulator = new MatchSimulator({
      matchId: hookMatchId,
      logger,
      hooks: createSimulationHooks(logger),
    });

    const outcome = await simulator.tick();
    expect(outcome).not.toBeNull();
    expect(outcome!.inningsCompleted).toBe(1);
    expect(outcome!.committed).not.toBeNull();

    // The persisted ball exists BEFORE hooks run (persist-before-broadcast).
    const stored = await db.ball.findUnique({
      where: { matchId_seq: { matchId: hookMatchId, seq: outcome!.committed!.ball.seq } },
    });
    expect(stored).not.toBeNull();

    // Summary generation is async off the hot path — poll for it.
    const summary = await waitFor(() =>
      db.commentary.findFirst({
        where: { matchId: hookMatchId, kind: "INNINGS_SUMMARY", inningsNumber: 1 },
      }),
    );
    expect(summary).not.toBeNull();
    expect(summary!.highlights).toHaveLength(3);
    expect(summary!.text).toContain("India");

    // Chase is underway with the target set.
    const match = await db.match.findUniqueOrThrow({ where: { id: hookMatchId } });
    expect(match.currentInningsNumber).toBe(2);
    const chase = await db.innings.findUniqueOrThrow({
      where: { matchId_number: { matchId: hookMatchId, number: 2 } },
    });
    expect(chase.status).toBe("IN_PROGRESS");
    expect(chase.target).toBe(121);
  });
});
