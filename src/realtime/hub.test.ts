/**
 * Phase 8 — WebSocket realtime tests.
 *
 * - `parseTarget` unit tests (pure, always run).
 * - Real `ws` client integration tests against a live HTTP server (DB-gated):
 *   replay, live ball events, chat/commentary fan-out, close codes, origin.
 * - Deterministic handoff tests with a fake socket: a broadcast that lands
 *   DURING the replay must neither be lost nor duplicated.
 *
 * The test process forces the keyless AI path (Prisma re-loads .env, so the
 * keys are blanked to "" — dotenv never overrides an existing value) so no
 * test ever makes a network call.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import request from "supertest";
import { WebSocket, type ClientOptions } from "ws";
import { PrismaClient } from "@prisma/client";
import { createApp } from "../api/app.js";
import { parseEnv } from "../config/env.js";
import { createLogger } from "../config/logger.js";
import { getJwtSecret, signToken } from "../lib/jwt.js";
import { getPrisma, closePrisma } from "../infrastructure/prisma.js";
import { closeRedis } from "../infrastructure/redis.js";
import { MatchSimulator } from "../simulation/simulator.js";
import { createSimulationHooks } from "../simulation/hooks.js";
import {
  RealtimeHub,
  getHub,
  parseTarget,
  type ClientSocket,
  type RealtimeEvent,
} from "./hub.js";

const prisma = new PrismaClient();

// Blank AI keys AFTER PrismaClient construction: Prisma loads .env into
// process.env, but dotenv never overrides an existing (empty) value — so
// hasAiKey() stays false for the whole process (including the Neon AI
// Gateway vars, which are also present in .env).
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
  console.warn("[hub.test] PostgreSQL unreachable — skipping WebSocket tests.");
}

const env = parseEnv({ NODE_ENV: "test" });
const logger = createLogger(env);
const app = createApp({ env, logger });

const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const matchId = `ws${runId}`;
const username = `wsu${runId}`;
const ALLOWED_ORIGIN = "http://localhost:5173";

let server: Server | null = null;
let token = "";

/** Seeded state: 5 balls (seq 1..5), innings 1 in progress at 12/1 (5 balls). */
const SEEDED_SEQS = [1, 2, 3, 4, 5];

class WsClient {
  readonly events: RealtimeEvent[] = [];
  closeCode: number | null = null;
  private readonly ws: WebSocket;

  private constructor(ws: WebSocket) {
    this.ws = ws;
  }

  static open(url: string, options?: ClientOptions): Promise<WsClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, options);
      const client = new WsClient(ws);
      let opened = false;
      ws.on("message", (data) => {
        client.events.push(JSON.parse(String(data)) as RealtimeEvent);
      });
      ws.on("close", (code) => {
        client.closeCode = code;
      });
      ws.on("error", (error: Error) => {
        if (!opened) reject(error);
      });
      ws.on("open", () => {
        opened = true;
        resolve(client);
      });
    });
  }

  async waitFor(
    predicate: (event: RealtimeEvent) => boolean,
    timeoutMs = 5000,
  ): Promise<RealtimeEvent> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const found = this.events.find(predicate);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`timeout waiting for event; got ${JSON.stringify(this.events)}`);
  }

  async waitForClose(timeoutMs = 5000): Promise<number> {
    const start = Date.now();
    while (this.closeCode === null && Date.now() - start < timeoutMs) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    if (this.closeCode === null) {
      throw new Error(`timeout waiting for close; got ${JSON.stringify(this.events)}`);
    }
    return this.closeCode;
  }

  close(): void {
    this.ws.close();
  }
}

/** Minimal socket stand-in for deterministic handoff/heartbeat tests. */
class FakeSocket {
  readyState: number = WebSocket.OPEN;
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  pings = 0;
  terminated = false;

  on(_event: string, _listener: (...args: unknown[]) => void): void {
    // No-op: pong/close listeners are irrelevant for these tests.
  }

  send(data: string): void {
    this.sent.push(data);
  }

  ping(): void {
    this.pings += 1;
  }

  terminate(): void {
    this.terminated = true;
    this.readyState = WebSocket.CLOSED;
  }

  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
    this.readyState = WebSocket.CLOSED;
  }

  events(): RealtimeEvent[] {
    return this.sent.map((raw) => JSON.parse(raw) as RealtimeEvent);
  }

  ballSeqs(): number[] {
    return this.events()
      .filter((event): event is { type: "ball"; seq: number } => event.type === "ball")
      .map((event) => event.seq);
  }
}

beforeAll(async () => {
  if (!hasDb) return;
  const db = getPrisma();

  const user = await db.user.create({
    data: {
      email: `ws-${runId}@krikbuzz.test`,
      username,
      passwordHash: "x",
      role: "USER",
    },
  });
  token = signToken({ sub: user.id, username: user.username, role: "USER" }, getJwtSecret());

  await db.match.create({
    data: {
      id: matchId,
      title: "WS Test Match",
      teamA: "India",
      teamB: "Australia",
      status: "LIVE",
      currentInningsNumber: 1,
      lastSeq: SEEDED_SEQS.length,
      innings: {
        create: [
          {
            number: 1,
            battingTeam: "India",
            bowlingTeam: "Australia",
            status: "IN_PROGRESS",
            totalRuns: 12,
            wickets: 1,
            legalBalls: SEEDED_SEQS.length,
          },
          { number: 2, battingTeam: "Australia", bowlingTeam: "India" },
        ],
      },
    },
  });

  for (const seq of SEEDED_SEQS) {
    await db.ball.create({
      data: {
        matchId,
        seq,
        inningsNumber: 1,
        overNumber: 0,
        ballInOver: seq - 1,
        runs: seq % 2,
        batter: "S. Gill",
        bowler: "P. Cummins",
        description: "delivery",
        displayOver: 1,
      },
    });
  }

  server = app.listen(0);
  await once(server, "listening");
  getHub().attach(server, logger, { allowedOrigins: [ALLOWED_ORIGIN] });
});

afterAll(async () => {
  await getHub().close();
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
  await closeRedis();
  if (hasDb) {
    await prisma.match.delete({ where: { id: matchId } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { username } });
    await closePrisma();
  }
});

function wsUrl(query: string): string {
  const address = server?.address() as AddressInfo;
  return `ws://localhost:${address.port}/ws${query}`;
}

// ---------------------------------------------------------------------------
// parseTarget (pure, no DB)
// ---------------------------------------------------------------------------

describe("parseTarget", () => {
  it("parses matchId and since", () => {
    expect(parseTarget("/ws?matchId=demo&since=12")).toEqual({
      matchId: "demo",
      since: 12,
    });
  });

  it("treats a missing since as live-only", () => {
    expect(parseTarget("/ws?matchId=demo")).toEqual({ matchId: "demo", since: null });
  });

  it("rejects a missing or empty matchId with 4400", () => {
    const result = parseTarget("/ws");
    expect("error" in result && result.code).toBe(4400);
    expect(parseTarget("/ws?matchId=")).toHaveProperty("code", 4400);
  });

  it("rejects malformed since values with 4400", () => {
    for (const since of ["abc", "-1", "1.5", "1e3", ""]) {
      const result = parseTarget(`/ws?matchId=demo&since=${since}`);
      expect("error" in result && result.code, `since=${since}`).toBe(4400);
    }
  });

  it("rejects malformed URLs with 4400", () => {
    const result = parseTarget("http://[");
    expect("error" in result && result.code).toBe(4400);
  });
});

// ---------------------------------------------------------------------------
// Real WebSocket integration (DB-gated)
// ---------------------------------------------------------------------------

describe.skipIf(!hasDb)("WebSocket /ws", () => {
  it("replays missed balls in seq order", async () => {
    const client = await WsClient.open(wsUrl(`?matchId=${matchId}&since=0`));
    // All 5 seeded balls arrive before we assert (replay is on connect).
    for (const seq of SEEDED_SEQS) {
      await client.waitFor((event) => event.type === "ball" && event.seq === seq);
    }
    expect(client.events).toEqual(SEEDED_SEQS.map((seq) => ({ type: "ball", seq })));
    client.close();
  });

  it("replays only balls with seq > since", async () => {
    const client = await WsClient.open(wsUrl(`?matchId=${matchId}&since=3`));
    await client.waitFor((event) => event.type === "ball" && event.seq === 5);
    expect(client.events).toEqual([
      { type: "ball", seq: 4 },
      { type: "ball", seq: 5 },
    ]);
    client.close();
  });

  it("connects live-only when since is omitted", async () => {
    const client = await WsClient.open(wsUrl(`?matchId=${matchId}`));
    // No replay: give the server a moment, then nothing should have arrived.
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(client.events).toHaveLength(0);
    client.close();
  });

  it("accepts the allowed Origin and rejects others with 4403", async () => {
    const ok = await WsClient.open(wsUrl(`?matchId=${matchId}&since=4`), {
      headers: { Origin: ALLOWED_ORIGIN },
    });
    await ok.waitFor((event) => event.type === "ball" && event.seq === 5);
    expect(ok.closeCode).toBeNull();
    ok.close();

    const rejected = await WsClient.open(wsUrl(`?matchId=${matchId}&since=4`), {
      headers: { Origin: "http://evil.example" },
    });
    const error = await rejected.waitFor((event) => event.type === "error");
    expect(error).toEqual({ type: "error", error: "Origin not allowed" });
    expect(await rejected.waitForClose()).toBe(4403);
  });

  it("closes unknown matches with 4404 after an error event", async () => {
    const client = await WsClient.open(wsUrl("?matchId=no-such-match&since=0"));
    const error = await client.waitFor((event) => event.type === "error");
    expect(error).toEqual({ type: "error", error: "Match not found" });
    expect(await client.waitForClose()).toBe(4404);
  });

  it("closes invalid query params with 4400", async () => {
    const missing = await WsClient.open(wsUrl(""));
    expect(await missing.waitForClose()).toBe(4400);

    const badSince = await WsClient.open(wsUrl(`?matchId=${matchId}&since=abc`));
    expect(await badSince.waitForClose()).toBe(4400);
  });

  it("streams a live {type:'ball', seq} event after a committed tick", async () => {
    const client = await WsClient.open(wsUrl(`?matchId=${matchId}&since=5`));
    // Wait for the replay phase to finish (nothing beyond seq 5 exists yet).
    await new Promise((resolve) => setTimeout(resolve, 100));

    const simulator = new MatchSimulator({
      matchId,
      logger,
      hooks: createSimulationHooks(logger),
    });
    const outcome = await simulator.tick();
    expect(outcome?.committed).not.toBeNull();
    const seq = outcome!.committed!.ball.seq;
    expect(seq).toBe(6);

    const event = await client.waitFor((entry) => entry.type === "ball");
    expect(event).toEqual({ type: "ball", seq });

    // Persist-before-broadcast: the row exists the moment the event arrives.
    const stored = await getPrisma().ball.findUnique({
      where: { matchId_seq: { matchId, seq } },
    });
    expect(stored).not.toBeNull();
    client.close();
  });

  it("fans out approved chat messages as {type:'chat'}", async () => {
    const client = await WsClient.open(wsUrl(`?matchId=${matchId}`));
    await new Promise((resolve) => setTimeout(resolve, 100));

    const res = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "WS fan-out test" });
    expect(res.status).toBe(201);

    const event = await client.waitFor((entry) => entry.type === "chat");
    expect(event).toMatchObject({
      type: "chat",
      message: { text: "WS fan-out test", status: "APPROVED", username },
    });
    client.close();
  });

  it("fans out new commentary as {type:'commentary'}", async () => {
    const { generateInningsSummary } = await import("../ai/commentary.js");
    const client = await WsClient.open(wsUrl(`?matchId=${matchId}`));
    await new Promise((resolve) => setTimeout(resolve, 100));

    await generateInningsSummary(matchId, 2, logger);

    const event = await client.waitFor((entry) => entry.type === "commentary");
    expect(event).toMatchObject({
      type: "commentary",
      commentary: { kind: "INNINGS_SUMMARY", inningsNumber: 2 },
    });
    const commentary = (event as unknown as { commentary: { highlights: string[] } })
      .commentary;
    expect(commentary.highlights).toHaveLength(3);
    client.close();
  });
});

// ---------------------------------------------------------------------------
// Deterministic replay → live handoff (fake socket, DB-backed replay)
// ---------------------------------------------------------------------------

describe.skipIf(!hasDb)("replay → live handoff", () => {
  it("queues broadcasts during the replay and flushes without gaps or dupes", async () => {
    const hub = new RealtimeHub();
    const socket = new FakeSocket();

    // Don't await: registration happens synchronously before the first await,
    // so both broadcasts below land while the replay query is in flight.
    const connection = hub.handleConnection(
      socket as unknown as ClientSocket,
      `/ws?matchId=${matchId}&since=0`,
    );
    hub.broadcast(matchId, { type: "ball", seq: 3 }); // already replayed -> deduped
    hub.broadcast(matchId, { type: "ball", seq: 6 }); // new -> delivered after flush
    hub.broadcast(matchId, { type: "chat", message: { text: "during replay" } });
    await connection;

    // 1..5 from the replay, then 6 + chat from the flush — no dup of 3.
    expect(socket.ballSeqs()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(socket.events().at(-1)).toEqual({
      type: "chat",
      message: { text: "during replay" },
    });
    expect(socket.closed).toBeNull();
    await hub.close();
  });

  it("terminates a client that misses two heartbeats", async () => {
    const hub = new RealtimeHub();
    const socket = new FakeSocket();
    await hub.handleConnection(
      socket as unknown as ClientSocket,
      `/ws?matchId=${matchId}`,
    );

    hub.tickHeartbeat(); // first sweep: ping, mark not-alive
    expect(socket.pings).toBe(1);
    expect(socket.terminated).toBe(false);

    hub.tickHeartbeat(); // second sweep: no pong -> terminate
    expect(socket.terminated).toBe(true);
    await hub.close();
  });

  it("closes with 4404 on an unknown match (direct handleConnection)", async () => {
    const hub = new RealtimeHub();
    const socket = new FakeSocket();
    await hub.handleConnection(
      socket as unknown as ClientSocket,
      "/ws?matchId=missing-match&since=0",
    );
    expect(socket.events()).toEqual([{ type: "error", error: "Match not found" }]);
    expect(socket.closed?.code).toBe(4404);
    await hub.close();
  });
});
