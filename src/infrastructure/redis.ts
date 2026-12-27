import { Redis } from "ioredis";

// Lazy singleton Redis connections.
// Created on first use so unit tests never require a running Redis.

let publisher: Redis | undefined;
let subscriber: Redis | undefined;

export function getRedisPublisher(): Redis {
  publisher ??= new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
  });
  return publisher;
}

/** Separate connection for Pub/Sub (a subscribed connection cannot issue normal commands). */
export function getRedisSubscriber(): Redis {
  subscriber ??= new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
  });
  return subscriber;
}

export async function closeRedis(): Promise<void> {
  const connections = [publisher, subscriber].filter((c): c is Redis => c !== undefined);
  await Promise.all(
    connections.map(async (connection) => {
      try {
        await connection.quit();
      } catch {
        connection.disconnect();
      }
    }),
  );
  publisher = undefined;
  subscriber = undefined;
}
