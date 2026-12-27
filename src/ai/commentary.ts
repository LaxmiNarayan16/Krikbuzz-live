/**
 * AI ball commentary and innings summaries.
 *
 * Called from the simulator's post-commit hooks — never inline with the
 * ball broadcast. Every write is deduplicated (one commentary per ball,
 * one summary per innings). When no AI key is configured, ball commentary
 * is skipped entirely (no fabricated text) while innings summaries fall
 * back to verified fact lines so the feature always works.
 */
import type { Ball } from "@prisma/client";
import { Prisma } from "@prisma/client";
import type { Logger } from "../config/logger.js";
import { getPrisma } from "../infrastructure/prisma.js";
import { generateText, hasAiKey } from "./provider.js";
import { aggregateBatting, aggregateBowling, inningsFacts, inningsLine, oversStr } from "./facts.js";
import { getHub } from "../realtime/hub.js";
import type { Commentary } from "@prisma/client";

/** Shared serialization for the WebSocket fan-out. */
export function serialize(commentary: Commentary): Record<string, unknown> {
  return {
    kind: commentary.kind,
    ballSeq: commentary.ballSeq,
    inningsNumber: commentary.inningsNumber,
    text: commentary.text,
    highlights: commentary.highlights,
    createdAt: commentary.createdAt.toISOString(),
  };
}

/** Minimum gap between AI commentary generations per match (rate-limit friendly). */
const MIN_GAP_MS = 5000;
const lastGeneratedAt = new Map<string, number>();

export function isNotableBall(ball: Ball): boolean {
  return ball.runs >= 4 || ball.isWicket || ball.extraType !== null;
}

export async function generateBallCommentary(
  matchId: string,
  ball: Ball,
  logger: Logger,
): Promise<void> {
  if (!hasAiKey()) return;
  if (!isNotableBall(ball)) return;

  const last = lastGeneratedAt.get(matchId) ?? 0;
  if (Date.now() - last < MIN_GAP_MS) return;
  lastGeneratedAt.set(matchId, Date.now());

  const prisma = getPrisma();
  const innings = await prisma.innings.findUnique({
    where: { matchId_number: { matchId, number: ball.inningsNumber } },
  });
  const context = innings
    ? `Score: ${inningsLine(innings)}`
    : "";
  logger.debug({ matchId, seq: ball.seq }, "generating ball commentary");

  const prompt = [
    "Write one short, punchy live cricket commentary line (max 25 words) for this delivery.",
    "Excited broadcast style, no emojis, no hashtags, only the facts given.",
    context,
    `Delivery: ${ball.description} (over ${ball.displayOver}, ${ball.batter} facing ${ball.bowler})`,
  ].join("\n");

  const text = await generateText(prompt, { temperature: 0.9, maxTokens: 60 });

  try {
    const row = await prisma.commentary.create({
      data: {
        matchId,
        kind: "BALL",
        ballSeq: ball.seq,
        text: text.slice(0, 400),
      },
    });
    // Fan-out after persist (the GET feed and this broadcast agree).
    getHub().broadcast(matchId, { type: "commentary", commentary: serialize(row) });
  } catch (error) {
    // Unique violation = commentary already exists for this ball (dedup).
    if (
      !(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
    ) {
      throw error;
    }
  }
}

export interface SummaryPayload {
  summary: string;
  highlights: string[];
}

/** Extracts {summary, highlights:[3]} from a model response, or null. */
export function parseSummaryResponse(raw: string): SummaryPayload | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1)) as Partial<SummaryPayload>;
    if (typeof parsed.summary !== "string" || !Array.isArray(parsed.highlights)) return null;
    const highlights = parsed.highlights
      .filter((h): h is string => typeof h === "string" && h.trim().length > 0)
      .slice(0, 3)
      .map((h) => h.trim());
    if (highlights.length !== 3 || parsed.summary.trim().length === 0) return null;
    return { summary: parsed.summary.trim(), highlights };
  } catch {
    return null;
  }
}

/** Fact-based fallback: three grounded highlights, never invented. */
function factSummary(
  inningsNumber: number,
  lines: string[],
  topBatters: ReturnType<typeof aggregateBatting>,
  topBowlers: ReturnType<typeof aggregateBowling>,
  line: string,
): SummaryPayload {
  const candidates: string[] = [line];
  const topBatter = topBatters[0];
  if (topBatter) {
    candidates.push(`${topBatter.name} top-scored with ${topBatter.runs} (${topBatter.balls} balls)`);
  }
  const topBowler = topBowlers[0];
  if (topBowler && topBowler.wickets > 0) {
    candidates.push(
      `${topBowler.name} took ${topBowler.wickets} wicket${topBowler.wickets > 1 ? "s" : ""}`,
    );
  }
  candidates.push(...lines);

  const highlights: string[] = [];
  for (const candidate of candidates) {
    if (highlights.length >= 3) break;
    if (!highlights.includes(candidate)) highlights.push(candidate);
  }
  const filler = `${inningsNumber === 1 ? "First" : "Second"} innings complete`;
  while (highlights.length < 3) {
    highlights.push(filler);
  }

  return {
    summary: lines.join(" "),
    highlights,
  };
}

export async function generateInningsSummary(
  matchId: string,
  inningsNumber: number,
  logger: Logger,
): Promise<void> {
  const prisma = getPrisma();
  const innings = await prisma.innings.findUnique({
    where: { matchId_number: { matchId, number: inningsNumber } },
  });
  if (!innings) return;

  const match = await prisma.match.findUnique({ where: { id: matchId } });
  const { lines, topBatters, topBowlers } = await inningsFacts(matchId, inningsNumber);
  const line = inningsLine(innings);

  let payload: SummaryPayload | null = null;

  if (hasAiKey()) {
    try {
      const prompt = [
        "Summarize this completed cricket innings for a fan site.",
        'Respond ONLY with JSON: {"summary": "<2-3 sentence summary>", "highlights": ["<fact>", "<fact>", "<fact>"]}.',
        "Exactly 3 highlights. Use ONLY the verified facts below — no invented statistics.",
        "",
        `Match: ${match?.title ?? matchId}`,
        `Innings ${inningsNumber} (${oversStr(innings.legalBalls)} overs):`,
        ...lines.map((fact) => `- ${fact}`),
      ].join("\n");
      const raw = await generateText(prompt, { temperature: 0.4, maxTokens: 300 });
      payload = parseSummaryResponse(raw);
    } catch (error) {
      logger.warn({ err: error, matchId, inningsNumber }, "AI summary failed — using facts");
    }
  }

  if (!payload) {
    payload = factSummary(inningsNumber, lines, topBatters, topBowlers, line);
  }

  const data = {
    text: payload.summary.slice(0, 1000),
    highlights: payload.highlights,
  };

  // One summary per innings: update if it already exists.
  const existing = await prisma.commentary.findFirst({
    where: { matchId, kind: "INNINGS_SUMMARY", inningsNumber },
    select: { id: true },
  });
  const row = existing
    ? await prisma.commentary.update({ where: { id: existing.id }, data })
    : await prisma.commentary.create({
        data: { matchId, kind: "INNINGS_SUMMARY", inningsNumber, ...data },
      });

  // Fan-out after persist — subscribers see the summary on the live feed.
  getHub().broadcast(matchId, { type: "commentary", commentary: serialize(row) });

  logger.info({ matchId, inningsNumber }, "innings summary generated");
}
