import type { Server } from "node:http";
import { parseEnv } from "../config/env.js";
import { createLogger } from "../config/logger.js";
import { createApp } from "./app.js";

const env = parseEnv();
const logger = createLogger(env);
const app = createApp({ env, logger });

const server: Server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT }, "Krikbuzz Live API listening");
});

function shutdown(signal: string): void {
  logger.info({ signal }, "shutting down");
  server.close(() => {
    logger.info("server closed");
    process.exit(0);
  });
  // Force exit if connections refuse to drain
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
