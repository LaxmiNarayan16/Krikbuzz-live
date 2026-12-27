/**
 * WebSocket realtime hub — endpoint `/ws?matchId=<id>&since=<seq>`.
 *
 * Contract:
 * - On connect the server replays every ball with `seq > since` (missed-ball
 *   replay; omit `since` for live-only), then streams live events.
 * - Ball events are exactly `{type:"ball", seq:<int>}` and are emitted only
 *   AFTER the ball row committed (persist-before-broadcast — the simulator's
 *   `onBall` hook broadcasts from here).
 * - Also fans out `{type:"chat", message}` (approved messages) and
 *   `{type:"commentary", commentary}` (AI commentary / innings summaries),
 *   each persisted before broadcast.
 *
 * Lossless replay → live handoff: the client is registered BEFORE the replay
 * query runs; anything broadcast while the replay streams is queued and then
 * flushed with seq-based deduplication — no gaps, no duplicates, order
 * preserved.
 *
 * Close codes: 4400 bad request · 4403 origin not allowed · 4404 unknown
 * match · 4500 internal error · 1001 shutting down.
 *
 * Single-instance by design: the demo simulator runs in-process (module
 * registry), so fan-out is in-memory — no Redis Pub/Sub hop.
 */
import type { Server } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import type { Logger } from "../config/logger.js";
import { getPrisma } from "../infrastructure/prisma.js";

/** Events pushed to connected clients. */
export type RealtimeEvent =
  | { type: "ball"; seq: number }
  | { type: "chat"; message: Record<string, unknown> }
  | { type: "commentary"; commentary: Record<string, unknown> }
  | { type: "error"; error: string };

/** Minimal socket surface — `ws.WebSocket` satisfies it structurally. */
export interface ClientSocket {
  readyState: number;
  send(data: string): void;
  ping(): void;
  terminate(): void;
  close(code?: number, reason?: string): void;
  on(event: "pong", listener: () => void): void;
  on(event: "close", listener: () => void): void;
  on(event: "error", listener: (error: Error) => void): void;
}

interface Client {
  socket: ClientSocket;
  matchId: string;
  isAlive: boolean;
  /** True while the missed-ball replay streams; broadcasts queue up. */
  replaying: boolean;
  queue: RealtimeEvent[];
  /** Highest ball seq already delivered (replay/flush dedupe). */
  lastSentSeq: number;
}

export interface AttachOptions {
  /** Allowed browser Origin values for the upgrade request. Empty = allow all. */
  allowedOrigins?: string[];
  heartbeatMs?: number;
}

export interface ParsedTarget {
  matchId: string;
  /** Balls with seq > since are replayed; null = live-only. */
  since: number | null;
}

const HEARTBEAT_MS = 30_000;
const MAX_PAYLOAD_BYTES = 1024;

/**
 * Parses and validates `/ws?matchId=<id>&since=<seq>` — pure, no I/O.
 * Returns an error payload (with a close code) instead of throwing.
 */
export function parseTarget(
  rawUrl: string,
): ParsedTarget | { error: string; code: number } {
  let url: URL;
  try {
    url = new URL(rawUrl, "http://localhost");
  } catch {
    return { error: "Malformed request URL", code: 4400 };
  }

  const matchId = url.searchParams.get("matchId");
  if (!matchId || matchId.length > 128) {
    return { error: "matchId query parameter is required", code: 4400 };
  }

  const sinceRaw = url.searchParams.get("since");
  if (sinceRaw === null) {
    return { matchId, since: null };
  }
  if (!/^\d{1,15}$/.test(sinceRaw)) {
    return { error: "since must be a non-negative integer", code: 4400 };
  }
  const since = Number(sinceRaw);
  if (!Number.isSafeInteger(since)) {
    return { error: "since must be a non-negative integer", code: 4400 };
  }
  return { matchId, since };
}

export class RealtimeHub {
  private readonly byMatch = new Map<string, Set<Client>>();
  private wss: WebSocketServer | null = null;
  private heartbeat: NodeJS.Timeout | null = null;
  private logger: Logger | null = null;
  private allowedOrigins: string[] = [];

  /** Attaches the hub to an HTTP server's `/ws` upgrades. Idempotent. */
  attach(server: Server, logger: Logger, options: AttachOptions = {}): void {
    if (this.wss) return;
    this.logger = logger;
    this.allowedOrigins = options.allowedOrigins ?? [];
    this.wss = new WebSocketServer({
      server,
      path: "/ws",
      maxPayload: MAX_PAYLOAD_BYTES,
    });
    this.wss.on("connection", (socket, request) => {
      void this.handleConnection(socket, request.url ?? "/ws", request.headers.origin);
    });
    this.startHeartbeat(options.heartbeatMs ?? HEARTBEAT_MS);
  }

  /**
   * Registers the client, validates the target, replays missed balls, then
   * flushes anything queued during the replay. Public for direct testing.
   *
   * Registration happens BEFORE the first await so the replay → live handoff
   * can neither drop nor duplicate a broadcast.
   */
  async handleConnection(
    socket: ClientSocket,
    rawUrl: string,
    origin?: string,
  ): Promise<void> {
    const target = parseTarget(rawUrl);
    if ("error" in target) {
      this.rejectSocket(socket, target.code, target.error);
      return;
    }

    if (
      origin &&
      this.allowedOrigins.length > 0 &&
      !this.allowedOrigins.includes(origin)
    ) {
      this.rejectSocket(socket, 4403, "Origin not allowed");
      return;
    }

    const client: Client = {
      socket,
      matchId: target.matchId,
      isAlive: true,
      replaying: true,
      queue: [],
      lastSentSeq: target.since ?? -1,
    };
    this.addClient(client);
    socket.on("close", () => this.removeClient(client));
    socket.on("error", () => this.removeClient(client));
    socket.on("pong", () => {
      client.isAlive = true;
    });

    try {
      const match = await getPrisma().match.findUnique({
        where: { id: client.matchId },
        select: { id: true },
      });
      if (!match) {
        this.rejectClient(client, 4404, "Match not found");
        return;
      }

      if (target.since !== null) {
        const balls = await getPrisma().ball.findMany({
          where: { matchId: client.matchId, seq: { gt: target.since } },
          orderBy: { seq: "asc" },
          select: { seq: true },
        });
        for (const ball of balls) {
          // Client disconnected mid-replay — stop streaming.
          if (socket.readyState !== WebSocket.OPEN) return;
          this.sendEvent(client, { type: "ball", seq: ball.seq });
        }
      }
    } catch (error) {
      this.logger?.error(
        { err: error, matchId: client.matchId },
        "websocket replay failed",
      );
      this.rejectClient(client, 4500, "Internal server error");
      return;
    } finally {
      // Synchronous handoff: queued events flush with dedupe before any new
      // broadcast can interleave (JS is single-threaded here).
      client.replaying = false;
      if (this.hasClient(client)) this.flush(client);
    }
  }

  /** Fans an event out to every client of a match (queued during replay). */
  broadcast(matchId: string, event: RealtimeEvent): void {
    const clients = this.byMatch.get(matchId);
    if (!clients || clients.size === 0) return;
    const payload = JSON.stringify(event);
    for (const client of clients) {
      this.deliver(client, event, payload);
    }
  }

  /** One heartbeat sweep: terminate sockets that missed two pongs. */
  tickHeartbeat(): void {
    for (const client of this.allClients()) {
      if (!client.isAlive) {
        client.socket.terminate();
        this.removeClient(client);
        continue;
      }
      client.isAlive = false;
      client.socket.ping();
    }
  }

  /** Closes every client and detaches from the HTTP server. */
  async close(): Promise<void> {
    if (this.heartbeat) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
    for (const client of this.allClients()) {
      client.socket.close(1001, "Server shutting down");
    }
    this.byMatch.clear();
    const wss = this.wss;
    this.wss = null;
    if (wss) {
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    }
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private startHeartbeat(intervalMs: number): void {
    if (this.heartbeat) return;
    this.heartbeat = setInterval(() => this.tickHeartbeat(), intervalMs);
    this.heartbeat.unref?.();
  }

  private addClient(client: Client): void {
    let set = this.byMatch.get(client.matchId);
    if (!set) {
      set = new Set();
      this.byMatch.set(client.matchId, set);
    }
    set.add(client);
  }

  private removeClient(client: Client): void {
    const set = this.byMatch.get(client.matchId);
    if (!set) return;
    set.delete(client);
    if (set.size === 0) this.byMatch.delete(client.matchId);
  }

  private hasClient(client: Client): boolean {
    return this.byMatch.get(client.matchId)?.has(client) ?? false;
  }

  private allClients(): Client[] {
    const clients: Client[] = [];
    for (const set of this.byMatch.values()) clients.push(...set);
    return clients;
  }

  /** Delivers one event, queueing it while the replay is still streaming. */
  private deliver(client: Client, event: RealtimeEvent, payload: string): void {
    if (client.replaying) {
      client.queue.push(event);
      return;
    }
    this.sendPayload(client, payload, event);
  }

  private sendEvent(client: Client, event: RealtimeEvent): void {
    this.sendPayload(client, JSON.stringify(event), event);
  }

  private sendPayload(client: Client, payload: string, event: RealtimeEvent): void {
    if (client.socket.readyState !== WebSocket.OPEN) return;
    client.socket.send(payload);
    if (event.type === "ball" && event.seq > client.lastSentSeq) {
      client.lastSentSeq = event.seq;
    }
  }

  /** Flushes queued events, skipping balls the replay already delivered. */
  private flush(client: Client): void {
    const queued = client.queue.splice(0);
    for (const event of queued) {
      if (event.type === "ball" && event.seq <= client.lastSentSeq) continue;
      this.sendEvent(client, event);
    }
  }

  private rejectClient(client: Client, code: number, error: string): void {
    this.rejectSocket(client.socket, code, error);
    this.removeClient(client);
  }

  private rejectSocket(socket: ClientSocket, code: number, error: string): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "error", error }));
    }
    socket.close(code, error.slice(0, 120));
  }
}

let hub: RealtimeHub | null = null;

/** Process-wide hub (single-instance deployment matches the simulator). */
export function getHub(): RealtimeHub {
  hub ??= new RealtimeHub();
  return hub;
}
