/**
 * Phase 6 — fan chat integration tests (moderation + rate limiting).
 * DB tests skip when PostgreSQL is unreachable; the 429 test additionally
 * skips when Redis is unreachable (rate limiter fails open there).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { createApp } from "./app.js";
import { parseEnv } from "../config/env.js";
import { createLogger } from "../config/logger.js";
import { getJwtSecret, signToken } from "../lib/jwt.js";
import { getPrisma, closePrisma } from "../infrastructure/prisma.js";
import { getRedisPublisher, closeRedis } from "../infrastructure/redis.js";

const prisma = new PrismaClient();

// Prisma Client loads .env into process.env on construction; force the
// keyless path so moderation deterministically uses the blocklist and no
// test ever makes a network call to Gemini/OpenAI/the Neon AI Gateway.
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

async function redisAvailable(): Promise<boolean> {
  try {
    const redis = getRedisPublisher();
    const timeout = new Promise<never>((_, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), 1500);
      timer.unref?.();
    });
    const reply = await Promise.race([redis.ping(), timeout]);
    return reply === "PONG";
  } catch {
    return false;
  }
}

const hasDb = await databaseAvailable();
const hasRedis = hasDb ? await redisAvailable() : false;
if (!hasDb) {
  console.warn("[chat.test] PostgreSQL unreachable — skipping chat tests.");
} else if (!hasRedis) {
  console.warn("[chat.test] Redis unreachable — skipping the 429 rate-limit test.");
}

const env = parseEnv({ NODE_ENV: "test" });
const logger = createLogger(env);
const app = createApp({ env, logger });

const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const matchId = `chat${runId}`;
const users = { chatter: `ch${runId}`, rater: `rt${runId}` };
const tokens: Record<string, string> = {};

beforeAll(async () => {
  if (!hasDb) return;
  const prisma2 = getPrisma();
  for (const [key, username] of Object.entries(users)) {
    const user = await prisma2.user.create({
      data: {
        email: `chat-${key}-${runId}@krikbuzz.test`,
        username,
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
      title: "Chat Test Match",
      teamA: "India",
      teamB: "Australia",
      status: "LIVE",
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
  await closeRedis();
  if (hasDb) {
    await prisma.match.delete({ where: { id: matchId } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { username: { in: Object.values(users) } } });
    await closePrisma();
  }
});

function postChat(token: string, text: string, id = matchId) {
  return request(app)
    .post(`/api/matches/${id}/chat`)
    .set("Authorization", `Bearer ${token}`)
    .send({ text });
}

function tok(key: keyof typeof users): string {
  const value = tokens[key];
  if (!value) throw new Error(`missing token for ${key}`);
  return value;
}

describe.skipIf(!hasDb)("POST /api/matches/:id/chat", () => {
  it("requires authentication (401)", async () => {
    const res = await request(app).post(`/api/matches/${matchId}/chat`).send({ text: "hi" });
    expect(res.status).toBe(401);
  });

  it("validates the message with 400", async () => {
    const empty = await postChat(tok("chatter"), "");
    expect(empty.status).toBe(400);

    const tooLong = await postChat(tok("chatter"), "x".repeat(501));
    expect(tooLong.status).toBe(400);

    const missing = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${tok("chatter")}`)
      .send({});
    expect(missing.status).toBe(400);
  });

  it("404s for an unknown match", async () => {
    const res = await postChat(tok("chatter"), "hello", "no-such-match");
    expect(res.status).toBe(404);
  });

  it("persists an approved message and returns it (201)", async () => {
    const res = await postChat(tok("chatter"), "What a knock by Gill!");
    expect(res.status).toBe(201);
    expect(res.body.message).toMatchObject({
      text: "What a knock by Gill!",
      status: "APPROVED",
    });
    expect(res.body.message.username).toBe(users.chatter);
    expect(res.body.message.id).toBeTruthy();

    const stored = await getPrisma().chatMessage.findUniqueOrThrow({
      where: { id: res.body.message.id },
    });
    expect(stored.status).toBe("APPROVED");
    expect(stored.matchId).toBe(matchId);
  });

  it("rejects moderated content with 422 and persists it as REJECTED", async () => {
    const res = await postChat(tok("chatter"), "you are a fucking idiot");
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/moderation/i);
    expect(res.body.reason).toBeTruthy();

    const stored = await getPrisma().chatMessage.findFirstOrThrow({
      where: { matchId, text: "you are a fucking idiot" },
    });
    expect(stored.status).toBe("REJECTED");
    expect(stored.moderatedAt).not.toBeNull();
  });
});

describe.skipIf(!hasDb)("GET /api/matches/:id/chat", () => {
  it("returns only approved messages, ascending", async () => {
    await postChat(tok("chatter"), "second message");
    await postChat(tok("chatter"), "third message");

    const res = await request(app).get(`/api/matches/${matchId}/chat`);
    expect(res.status).toBe(200);
    expect(res.body.matchId).toBe(matchId);

    const texts = res.body.messages.map((m: { text: string }) => m.text);
    expect(texts).toContain("What a knock by Gill!");
    expect(texts).toContain("second message");
    expect(texts).toContain("third message");
    expect(texts).not.toContain("you are a fucking idiot"); // rejected never served

    // Ascending by createdAt
    const times = res.body.messages.map((m: { createdAt: string }) => m.createdAt);
    expect([...times].sort()).toEqual(times);

    // Every served message carries a username for display
    for (const message of res.body.messages) {
      expect(message.username).toBeTruthy();
      expect(message.status).toBe("APPROVED");
    }
  });

  it("limits page size", async () => {
    const res = await request(app).get(`/api/matches/${matchId}/chat?limit=1`);
    expect(res.status).toBe(200);
    expect(res.body.messages).toHaveLength(1);
    expect(res.body.messages[0].text).toBe("third message"); // latest
  });

  it("rejects invalid query params with 400", async () => {
    expect((await request(app).get(`/api/matches/${matchId}/chat?limit=0`)).status).toBe(400);
    expect((await request(app).get(`/api/matches/${matchId}/chat?limit=101`)).status).toBe(400);
    expect((await request(app).get(`/api/matches/${matchId}/chat?before=yesterday`)).status).toBe(
      400,
    );
  });

  it("404s for an unknown match", async () => {
    const res = await request(app).get("/api/matches/no-such-match/chat");
    expect(res.status).toBe(404);
  });
});

describe.skipIf(!hasDb || !hasRedis)("rate limiting (5 messages / 10s)", () => {
  it("allows 5 messages then returns 429 with Retry-After", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await postChat(tok("rater"), `rate test message ${i}`);
      statuses.push(res.status);
    }
    expect(statuses).toEqual([201, 201, 201, 201, 201]);

    const blocked = await postChat(tok("rater"), "one too many");
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/rate limit/i);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect(Number(blocked.headers["retry-after"])).toBeLessThanOrEqual(10);

    // Blocked messages are not persisted.
    const count = await getPrisma().chatMessage.count({
      where: { matchId, text: "one too many" },
    });
    expect(count).toBe(0);
  });
});
