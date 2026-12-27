import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "./app.js";
import { parseEnv } from "../config/env.js";
import { createLogger } from "../config/logger.js";

const env = parseEnv({ NODE_ENV: "test", CORS_ORIGIN: "http://localhost:5173" });
const logger = createLogger(env);
const app = createApp({ env, logger });

describe("GET /api/health", () => {
  it("returns exactly { status: 'ok' }", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });
});

describe("404 handling", () => {
  it("returns JSON for unknown routes", async () => {
    const res = await request(app).get("/api/nope");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", path: "/api/nope" });
  });
});

describe("JSON body parsing", () => {
  it("rejects malformed JSON with 400", async () => {
    const res = await request(app)
      .post("/api/health")
      .set("Content-Type", "application/json")
      .send("{ not json");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Malformed JSON body" });
  });
});
