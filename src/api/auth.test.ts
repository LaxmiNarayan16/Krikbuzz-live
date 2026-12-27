/**
 * Phase 3 — auth API integration tests.
 * Skips cleanly when PostgreSQL is unreachable.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { NextFunction, Request, Response } from "express";
import { PrismaClient } from "@prisma/client";
import { createApp } from "./app.js";
import { parseEnv } from "../config/env.js";
import { createLogger } from "../config/logger.js";
import { requireAdmin, requireAuth } from "./middleware/auth.js";
import { getJwtSecret, signToken, verifyToken } from "../lib/jwt.js";
import { HttpError } from "./http-error.js";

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
  console.warn("[auth.test] PostgreSQL unreachable — skipping auth integration tests.");
}

const env = parseEnv({ NODE_ENV: "test" });
const logger = createLogger(env);
const app = createApp({ env, logger });

// Unique per-run suffix: base36 timestamp + 5 random chars (13 chars total,
// so usernames like `fan_<runId>` stay within the 20-char limit).
const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const createdUserIds: string[] = [];

afterAll(async () => {
  if (!hasDb) return;
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await prisma.$disconnect();
});

describe.skipIf(!hasDb)("POST /api/auth/signup", () => {
  it("creates a user and returns { token, user }", async () => {
    const res = await request(app).post("/api/auth/signup").send({
      email: `Fan-${runId}@Example.com`,
      username: `fan_${runId}`,
      password: "strong-pass-1",
    });

    expect(res.status).toBe(201);
    expect(Object.keys(res.body).sort()).toEqual(["token", "user"]);
    expect(typeof res.body.token).toBe("string");
    expect(res.body.user).toMatchObject({
      username: `fan_${runId}`,
      email: `fan-${runId}@example.com`, // normalized to lowercase
      role: "USER",
    });
    expect(res.body.user).not.toHaveProperty("passwordHash");
    expect(res.body.user.id).toBeTruthy();
    createdUserIds.push(res.body.user.id);

    // Token is a valid signed JWT carrying the user's identity.
    const payload = verifyToken(res.body.token, getJwtSecret());
    expect(payload.sub).toBe(res.body.user.id);
    expect(payload.username).toBe(`fan_${runId}`);
    expect(payload.role).toBe("USER");
  });

  it("rejects a duplicate email with 409", async () => {
    const res = await request(app).post("/api/auth/signup").send({
      email: `dup-${runId}@krikbuzz.test`,
      username: `other_${runId}`,
      password: "strong-pass-1",
    });
    expect(res.status).toBe(201);
    createdUserIds.push(res.body.user.id);

    const dup = await request(app).post("/api/auth/signup").send({
      email: `dup-${runId}@krikbuzz.test`,
      username: `unique_${runId}`,
      password: "strong-pass-1",
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toMatch(/already registered/i);
  });

  it("rejects a duplicate username with 409", async () => {
    const res = await request(app).post("/api/auth/signup").send({
      email: `taken-${runId}@krikbuzz.test`,
      username: `fan_${runId}`, // used by the first test
      password: "strong-pass-1",
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already taken/i);
  });

  it("rejects invalid payloads with 400", async () => {
    const shortPassword = await request(app).post("/api/auth/signup").send({
      email: `x-${runId}@krikbuzz.test`,
      username: `x_${runId}`,
      password: "short",
    });
    expect(shortPassword.status).toBe(400);
    expect(shortPassword.body.error).toMatch(/validation/i);

    const badEmail = await request(app).post("/api/auth/signup").send({
      email: "not-an-email",
      username: `y_${runId}`,
      password: "strong-pass-1",
    });
    expect(badEmail.status).toBe(400);

    const badUsername = await request(app).post("/api/auth/signup").send({
      email: `z-${runId}@krikbuzz.test`,
      username: "has spaces!",
      password: "strong-pass-1",
    });
    expect(badUsername.status).toBe(400);
  });
});

describe.skipIf(!hasDb)("POST /api/auth/login", () => {
  it("returns { token, user } for correct credentials", async () => {
    const signup = await request(app).post("/api/auth/signup").send({
      email: `login-${runId}@krikbuzz.test`,
      username: `login_${runId}`,
      password: "correct-horse-1",
    });
    expect(signup.status).toBe(201);
    createdUserIds.push(signup.body.user.id);

    const res = await request(app).post("/api/auth/login").send({
      email: `login-${runId}@krikbuzz.test`,
      password: "correct-horse-1",
    });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["token", "user"]);
    expect(res.body.user.username).toBe(`login_${runId}`);
    expect(res.body.user).not.toHaveProperty("passwordHash");
  });

  it("rejects a wrong password with 401", async () => {
    const res = await request(app).post("/api/auth/login").send({
      email: `login-${runId}@krikbuzz.test`,
      password: "wrong-password-1",
    });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Invalid email or password");
  });

  it("rejects an unknown email with 401 and the same message", async () => {
    const res = await request(app).post("/api/auth/login").send({
      email: `nobody-${runId}@krikbuzz.test`,
      password: "whatever-123",
    });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Invalid email or password");
  });

  it("rejects a malformed body with 400", async () => {
    const res = await request(app).post("/api/auth/login").send({ email: "" });
    expect(res.status).toBe(400);
  });
});

describe("requireAuth / requireAdmin middleware", () => {
  function fakeCall(
    middleware: (req: Request, res: Response, next: NextFunction) => void,
    req: Partial<Request>,
  ): { next: ReturnType<typeof vi.fn>; res: Response; req: Request } {
    const next = vi.fn();
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    } as unknown as Response;
    middleware(req as Request, res, next);
    return { next, res, req: req as Request };
  }

  it("rejects a missing token with 401", () => {
    const { next } = fakeCall(requireAuth, { headers: {} });
    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0]?.[0] as HttpError;
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(401);
  });

  it("rejects a malformed token with 401", () => {
    const { next } = fakeCall(requireAuth, {
      headers: { authorization: "Bearer not-a-jwt" },
    });
    const err = next.mock.calls[0]?.[0] as HttpError;
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(401);
  });

  it("accepts a valid token and attaches req.user", async () => {
    const token = signToken(
      { sub: "user-1", username: "tester", role: "USER" },
      getJwtSecret(),
    );
    const { next, req } = fakeCall(requireAuth, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(next).toHaveBeenCalledWith();
    expect(req.user).toEqual({ id: "user-1", username: "tester", role: "USER" });
  });

  it("requireAdmin allows ADMIN and blocks USER with 403", () => {
    const admin = fakeCall(requireAdmin, {
      user: { id: "1", username: "a", role: "ADMIN" },
    } as Partial<Request>);
    expect(admin.next).toHaveBeenCalledWith();

    const user = fakeCall(requireAdmin, {
      user: { id: "2", username: "b", role: "USER" },
    } as Partial<Request>);
    const err = user.next.mock.calls[0]?.[0] as HttpError;
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(403);
  });
});
