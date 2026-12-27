import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import cors from "cors";
import { ZodError } from "zod";
import type { Env } from "../config/env.js";
import type { Logger } from "../config/logger.js";
import { HttpError } from "./http-error.js";
import { authRouter } from "./routes/auth.js";
import { healthRouter } from "./routes/health.js";
import { createMatchesRouter } from "./routes/matches.js";
import { predictionsRouter } from "./routes/predictions.js";
import { createChatRouter } from "./routes/chat.js";
import { createAiRouter } from "./routes/ai.js";

export interface AppDeps {
  env: Env;
  logger: Logger;
}

export function createApp({ env, logger }: AppDeps): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(cors({ origin: env.CORS_ORIGIN, credentials: true }));
  app.use(express.json({ limit: "100kb" }));

  app.use((req, _res, next) => {
    logger.debug({ method: req.method, url: req.url }, "request");
    next();
  });

  app.use("/api", healthRouter);
  app.use("/api/auth", authRouter);
  app.use("/api", createMatchesRouter(logger));
  app.use("/api", predictionsRouter);
  app.use("/api", createChatRouter(logger));
  app.use("/api", createAiRouter(logger));

  // 404 — JSON, not the HTML default
  app.use((req: Request, res: Response) => {
    res.status(404).json({ error: "Not found", path: req.path });
  });

  // Error handler — JSON, never leaks stack traces to clients
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err instanceof ZodError) {
      res.status(400).json({
        error: "Validation failed",
        issues: err.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      });
      return;
    }
    if (err instanceof SyntaxError && "body" in err) {
      res.status(400).json({ error: "Malformed JSON body" });
      return;
    }
    logger.error({ err }, "unhandled error");
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
