/**
 * Fixed-window rate limiting backed by Redis.
 *
 * The core function takes an injected store so it is unit-testable without
 * a running Redis; `checkChatRateLimit` wires in the real client and fails
 * OPEN (allowing the message, with a logged warning) if Redis is
 * unreachable — chat availability must not depend on Redis uptime.
 */
import type { Logger } from "../config/logger.js";
import { getRedisPublisher } from "./redis.js";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

/** Minimal store surface — ioredis satisfies it structurally. */
export interface RateLimitStore {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  ttl(key: string): Promise<number>;
}

export const CHAT_RATE_LIMIT = { limit: 5, windowSec: 10 } as const;

const RATE_LIMIT_TIMEOUT_MS = 2000;

export async function fixedWindowRateLimit(
  store: RateLimitStore,
  key: string,
  limit: number,
  windowSec: number,
): Promise<RateLimitResult> {
  const count = await store.incr(key);
  if (count === 1) {
    // First message of the window starts the clock.
    await store.expire(key, windowSec);
  }

  let ttl = await store.ttl(key);
  if (ttl < 0) {
    // Key existed without an expiry (e.g. crash between INCR and EXPIRE) —
    // repair it so the window can never become permanent.
    await store.expire(key, windowSec);
    ttl = windowSec;
  }

  const allowed = count <= limit;
  return {
    allowed,
    remaining: Math.max(0, limit - count),
    retryAfterSec: allowed ? 0 : Math.max(1, ttl),
  };
}

/**
 * Chat rate limit: CHAT_RATE_LIMIT messages per window per user.
 * Fails open on Redis errors/timeouts.
 */
export async function checkChatRateLimit(
  userId: string,
  logger: Logger,
): Promise<RateLimitResult> {
  const key = `rl:chat:${userId}`;
  try {
    const redis = getRedisPublisher();
    const timeout = new Promise<never>((_, reject) => {
      const timer = setTimeout(
        () => reject(new Error("rate limiter timed out")),
        RATE_LIMIT_TIMEOUT_MS,
      );
      timer.unref?.();
    });
    return await Promise.race([
      fixedWindowRateLimit(
        redis,
        key,
        CHAT_RATE_LIMIT.limit,
        CHAT_RATE_LIMIT.windowSec,
      ),
      timeout,
    ]);
  } catch (error) {
    logger.warn({ err: error }, "rate limiter unavailable — failing open");
    return {
      allowed: true,
      remaining: CHAT_RATE_LIMIT.limit,
      retryAfterSec: 0,
    };
  }
}
