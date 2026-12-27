import { Router } from "express";
import { z } from "zod";
import type { ChatMessage } from "@prisma/client";
import { getPrisma } from "../../infrastructure/prisma.js";
import { checkChatRateLimit } from "../../infrastructure/rate-limit.js";
import { moderateText } from "../../moderation/moderate.js";
import { getHub } from "../../realtime/hub.js";
import { HttpError } from "../http-error.js";
import { requireAuth } from "../middleware/auth.js";
import { parseBody, paramId } from "../validation.js";
import type { Logger } from "../../config/logger.js";

export function createChatRouter(logger: Logger): Router {
  const router = Router();

  const postSchema = z.object({
    text: z
      .string()
      .trim()
      .min(1, "Message cannot be empty")
      .max(500, "Message must be 500 characters or fewer"),
  });

  const historySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    before: z.coerce.date().optional(),
  });

  function serialize(message: ChatMessage & { user: { username: string } }): Record<string, unknown> {
    return {
      id: message.id,
      userId: message.userId,
      username: message.user.username,
      text: message.text,
      status: message.status,
      createdAt: message.createdAt.toISOString(),
    };
  }

  // POST /api/matches/:id/chat {text}
  // Rate limited: 5 messages / 10s per user (429). Moderation reject: 422.
  router.post("/matches/:id/chat", requireAuth, async (req, res) => {
    const input = parseBody(postSchema, req.body);
    const matchId = paramId(req);
    const prisma = getPrisma();

    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });
    if (!match) throw new HttpError(404, `Match not found: ${matchId}`);

    // Rate limit first — protects the moderation call from abuse.
    const limit = await checkChatRateLimit(req.user!.id, logger);
    if (!limit.allowed) {
      res
        .status(429)
        .set("Retry-After", String(limit.retryAfterSec))
        .json({ error: "Rate limit exceeded — wait before sending more messages" });
      return;
    }

    const moderation = await moderateText(input.text, logger);
    if (!moderation.approved) {
      // Persist the rejection for moderation audit; never broadcast it.
      await prisma.chatMessage.create({
        data: {
          userId: req.user!.id,
          matchId,
          text: input.text,
          status: "REJECTED",
          moderatedAt: new Date(),
        },
      });
      res.status(422).json({
        error: "Message rejected by moderation",
        reason: moderation.reason,
      });
      return;
    }

    const message = await prisma.chatMessage.create({
      data: {
        userId: req.user!.id,
        matchId,
        text: input.text,
        status: "APPROVED",
        moderatedAt: new Date(),
      },
      include: { user: { select: { username: true } } },
    });

    // Fan-out to WebSocket subscribers — persisted first (the GET history
    // endpoint and this broadcast always agree).
    getHub().broadcast(matchId, { type: "chat", message: serialize(message) });

    res.status(201).json({ message: serialize(message) });
  });

  // GET /api/matches/:id/chat?limit=50&before=<ISO>
  // Latest approved messages, ascending, backwards-paginated by `before`.
  router.get("/matches/:id/chat", async (req, res) => {
    const parsed = historySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new HttpError(400, "limit must be 1-100 and before must be a valid date");
    }
    const matchId = paramId(req);
    const prisma = getPrisma();

    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });
    if (!match) throw new HttpError(404, `Match not found: ${matchId}`);

    const messages = await prisma.chatMessage.findMany({
      where: {
        matchId,
        status: "APPROVED",
        ...(parsed.data.before ? { createdAt: { lt: parsed.data.before } } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: parsed.data.limit,
      include: { user: { select: { username: true } } },
    });

    res.json({
      matchId,
      messages: messages.reverse().map(serialize),
    });
  });

  return router;
}
