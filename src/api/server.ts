import type { Server } from "node:http";
import { parseEnv } from "../config/env.js";
import { createLogger } from "../config/logger.js";
import { getPrisma } from "../infrastructure/prisma.js";
import { getSimulator, stopAllSimulators } from "../simulation/simulator.js";
import { createSimulationHooks } from "../simulation/hooks.js";
import { getHub } from "../realtime/hub.js";
import { createApp } from "./app.js";

const env = parseEnv();
const logger = createLogger(env);
const app = createApp({ env, logger });

const server: Server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT }, "Krikbuzz Live API listening");
  void startDemoSimulation();
});

// WebSocket realtime: /ws?matchId=<id>&since=<seq>
getHub().attach(server, logger, { allowedOrigins: env.CORS_ORIGIN });

/**
 * Starts the permanent demo match simulator at boot so the match runs
 * forever, independent of any browser session. SIM_INTERVAL_MS overrides
 * the cadence (used for demos/tests).
 */
async function startDemoSimulation(): Promise<void> {
  try {
    const prisma = getPrisma();
    const demo = await prisma.match.findUnique({
      where: { id: "demo" },
      select: { id: true },
    });
    if (!demo) {
      logger.warn("demo match not found — run `pnpm db:seed` to create it");
      return;
    }
    const intervalMs = Number(process.env.SIM_INTERVAL_MS ?? 3000);
    const simulator = getSimulator("demo", logger, intervalMs, createSimulationHooks(logger));
    simulator.start();
  } catch (error) {
    logger.error({ err: error }, "failed to start demo simulation");
  }
}

function shutdown(signal: string): void {
  logger.info({ signal }, "shutting down");
  stopAllSimulators();
  void getHub().close().finally(() => {
    server.close(() => {
      logger.info("server closed");
      process.exit(0);
    });
  });
  // Force exit if connections refuse to drain
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
