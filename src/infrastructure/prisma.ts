import { PrismaClient } from "@prisma/client";

// Singleton Prisma client — one connection pool per process.
// Instantiated lazily so tests that never touch the DB pay no cost.
let client: PrismaClient | undefined;

export function getPrisma(): PrismaClient {
  client ??= new PrismaClient();
  return client;
}

export async function closePrisma(): Promise<void> {
  if (client) {
    await client.$disconnect();
    client = undefined;
  }
}
