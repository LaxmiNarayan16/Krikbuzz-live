import { describe, expect, it } from "vitest";
import {
  fixedWindowRateLimit,
  CHAT_RATE_LIMIT,
  type RateLimitStore,
} from "./rate-limit.js";

/** In-memory Redis stand-in with a controllable clock. */
class MemoryStore implements RateLimitStore {
  private data = new Map<string, { count: number; expiresAt: number | null }>();
  private time = 0;

  advance(seconds: number): void {
    this.time += seconds * 1000;
  }

  /** Test helper: seed a key that has never been expired (ttl -> -1 path). */
  seedWithoutTtl(key: string, count: number): void {
    this.data.set(key, { count, expiresAt: null });
  }

  async incr(key: string): Promise<number> {
    const entry = this.data.get(key);
    if (!entry || (entry.expiresAt !== null && entry.expiresAt <= this.time)) {
      this.data.set(key, { count: 1, expiresAt: null });
      return 1;
    }
    entry.count += 1;
    return entry.count;
  }

  async expire(key: string, seconds: number): Promise<"OK"> {
    const entry = this.data.get(key);
    if (entry) entry.expiresAt = this.time + seconds * 1000;
    return "OK";
  }

  async ttl(key: string): Promise<number> {
    const entry = this.data.get(key);
    if (!entry) return -2;
    if (entry.expiresAt === null) return -1;
    return Math.max(0, Math.ceil((entry.expiresAt - this.time) / 1000));
  }
}

const { limit, windowSec } = CHAT_RATE_LIMIT;

describe("fixedWindowRateLimit", () => {
  it("allows up to the limit and blocks the next request", async () => {
    const store = new MemoryStore();
    for (let i = 1; i <= limit; i++) {
      const result = await fixedWindowRateLimit(store, "rl:chat:user1", limit, windowSec);
      expect(result.allowed, `request ${i}`).toBe(true);
      expect(result.remaining).toBe(limit - i);
      expect(result.retryAfterSec).toBe(0);
    }

    const blocked = await fixedWindowRateLimit(store, "rl:chat:user1", limit, windowSec);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
    expect(blocked.retryAfterSec).toBeLessThanOrEqual(windowSec);
  });

  it("resets after the window expires", async () => {
    const store = new MemoryStore();
    for (let i = 0; i < limit; i++) {
      await fixedWindowRateLimit(store, "rl:chat:user2", limit, windowSec);
    }
    expect((await fixedWindowRateLimit(store, "rl:chat:user2", limit, windowSec)).allowed).toBe(
      false,
    );

    store.advance(windowSec + 1);

    const afterWindow = await fixedWindowRateLimit(store, "rl:chat:user2", limit, windowSec);
    expect(afterWindow.allowed).toBe(true);
    expect(afterWindow.remaining).toBe(limit - 1);
  });

  it("keeps keys independent per user", async () => {
    const store = new MemoryStore();
    for (let i = 0; i < limit; i++) {
      await fixedWindowRateLimit(store, "rl:chat:alice", limit, windowSec);
    }
    expect((await fixedWindowRateLimit(store, "rl:chat:alice", limit, windowSec)).allowed).toBe(
      false,
    );
    expect((await fixedWindowRateLimit(store, "rl:chat:bob", limit, windowSec)).allowed).toBe(
      true,
    );
  });

  it("repairs a key that lost its expiry (never blocks forever)", async () => {
    const store = new MemoryStore();
    store.seedWithoutTtl("rl:chat:user3", limit + 5);

    const result = await fixedWindowRateLimit(store, "rl:chat:user3", limit, windowSec);
    expect(result.allowed).toBe(false);
    // Expiry was re-applied...
    expect(await store.ttl("rl:chat:user3")).toBe(windowSec);

    // ...so the window eventually resets.
    store.advance(windowSec + 1);
    const afterWindow = await fixedWindowRateLimit(store, "rl:chat:user3", limit, windowSec);
    expect(afterWindow.allowed).toBe(true);
  });
});
