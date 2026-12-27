import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    pool: "forks",
    env: {
      // Tests always run against the local Postgres, never the Neon production
      // branch. Prisma loads .env on client construction, and dotenv never
      // overrides an already-set value, so this pre-set value wins.
      DATABASE_URL: "postgresql://krikbuzz:krikbuzz@localhost:5432/krikbuzz",
      // The Neon AI Gateway vars from .env must never make tests think a
      // provider is configured — blanked here so every test file inherits the
      // keyless default (same dotenv-override rule as above).
      NEON_AI_GATEWAY_BASE_URL: "",
      NEON_AI_GATEWAY_TOKEN: "",
      NEON_AI_GATEWAY_MODEL: "",
    },
  },
});
