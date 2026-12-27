/**
 * Idempotent seed for local development.
 * Creates the permanent `demo` match (two innings) and one admin user
 * used by the admin-only simulate endpoint.
 *
 * Run: pnpm db:seed
 */
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main(): Promise<void> {
  // Admin user for POST /api/matches/:id/simulate (dev credentials only).
  const passwordHash = await bcrypt.hash("admin-dev-123", 10);
  await prisma.user.upsert({
    where: { email: "admin@krikbuzz.live" },
    update: {},
    create: {
      email: "admin@krikbuzz.live",
      username: "admin",
      passwordHash,
      role: "ADMIN",
    },
  });

  // The permanent demo match. The simulator owns its lifecycle: it flips
  // status to LIVE, advances innings, and appends balls forever.
  await prisma.match.upsert({
    where: { id: "demo" },
    update: {},
    create: {
      id: "demo",
      title: "India vs Australia — 1st T20I",
      teamA: "India",
      teamB: "Australia",
      venue: "Wankhede Stadium, Mumbai",
      status: "UPCOMING",
      currentInningsNumber: 1,
      innings: {
        create: [
          {
            number: 1,
            battingTeam: "India",
            bowlingTeam: "Australia",
            status: "NOT_STARTED",
          },
          {
            number: 2,
            battingTeam: "Australia",
            bowlingTeam: "India",
            status: "NOT_STARTED",
          },
        ],
      },
    },
  });

  console.log("Seed complete: demo match + admin user ready.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
