import { Router } from "express";
import { z } from "zod";
import type { Commentary } from "@prisma/client";
import { getPrisma } from "../../infrastructure/prisma.js";
import { HttpError } from "../http-error.js";
import { parseBody, paramId } from "../validation.js";
import { answerQuestion } from "../../ai/ask.js";
import type { Logger } from "../../config/logger.js";

export function createAiRouter(logger: Logger): Router {
  const router = Router();

  const askSchema = z.object({
    question: z.string().trim().min(1, "Question cannot be empty").max(300),
  });

  const commentarySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    after: z.coerce.date().optional(),
    kind: z.enum(["BALL", "INNINGS_SUMMARY"]).optional(),
  });

  function serialize(commentary: Commentary): Record<string, unknown> {
    return {
      kind: commentary.kind,
      ballSeq: commentary.ballSeq,
      inningsNumber: commentary.inningsNumber,
      text: commentary.text,
      highlights: commentary.highlights,
      createdAt: commentary.createdAt.toISOString(),
    };
  }

  // POST /api/matches/:id/ask {question} -> {answer}
  // Grounded in predefined DB fact queries — no invented stats.
  router.post("/matches/:id/ask", async (req, res) => {
    const input = parseBody(askSchema, req.body);
    const matchId = paramId(req);

    const match = await getPrisma().match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });
    if (!match) throw new HttpError(404, `Match not found: ${matchId}`);

    const { answer, source } = await answerQuestion(matchId, input.question);
    logger.debug({ matchId, source }, "ask answered");
    res.json({ answer });
  });

  // GET /api/matches/:id/commentary?limit=&after=<ISO>&kind=
  // New AI commentary rows since `after` (poll-friendly for the live feed).
  router.get("/matches/:id/commentary", async (req, res) => {
    const parsed = commentarySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new HttpError(
        400,
        "limit must be 1-100, after must be a valid date and kind must be BALL or INNINGS_SUMMARY",
      );
    }
    const matchId = paramId(req);
    const prisma = getPrisma();

    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });
    if (!match) throw new HttpError(404, `Match not found: ${matchId}`);

    const rows = await prisma.commentary.findMany({
      where: {
        matchId,
        ...(parsed.data.after ? { createdAt: { gt: parsed.data.after } } : {}),
        ...(parsed.data.kind ? { kind: parsed.data.kind } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: parsed.data.limit,
    });

    res.json({
      matchId,
      commentary: rows.reverse().map(serialize),
    });
  });

  return router;
}
