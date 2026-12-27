import pino from "pino";
import type { Env } from "./env.js";

export function createLogger(env: Env) {
  return pino({
    level: env.NODE_ENV === "test" ? "silent" : "info",
    base: { service: "krikbuzz-live" },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}

export type Logger = ReturnType<typeof createLogger>;
