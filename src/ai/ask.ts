/**
 * Ask-the-Match: grounded answers from predefined fact queries.
 *
 * The question is mapped to one of a fixed set of intents, each backed by
 * verified DB queries (never arbitrary SQL). When an AI key is configured
 * the facts are phrased by the model with strict instructions not to add
 * anything; otherwise the facts themselves form the answer. Either way the
 * numbers come from PostgreSQL — nothing is invented.
 */
import { getPrisma } from "../infrastructure/prisma.js";
import { generateText, hasAiKey } from "./provider.js";
import {
  leaderboardLines,
  matchStateLines,
  overLines,
  recentBallLines,
  inningsFacts,
} from "./facts.js";

export interface AskResult {
  answer: string;
  source: "ai" | "facts";
}

type Intent = "score" | "recent" | "over" | "batting" | "leaderboard" | "innings" | "general";

export function detectIntent(question: string): Intent {
  const q = question.toLowerCase();
  if (/\bleaderboard|\bpoints\b|\branking/.test(q)) return "leaderboard";
  if (/\blast\b|\brecent\b|\bjust now\b|\bhappen/.test(q)) return "recent";
  const overMatch = q.match(/\bover\s+(\d{1,2})\b/);
  if (overMatch) return "over";
  if (/\btop\b|\bscorer|\bbatting|\bbatter|\bbowler|\bwicket/.test(q)) return "batting";
  if (/\bscore|\bsituation|\bstatus\b|\blive\b|\bcurrent\b|\btarget\b|\bchase\b/.test(q)) {
    return "score";
  }
  if (/\bsummary|\binnings\b/.test(q)) return "innings";
  return "general";
}

interface FactContext {
  intent: Intent;
  facts: string[];
  /** For the "over" intent. */
  overNumber: number | null;
}

export async function buildFactContext(matchId: string, question: string): Promise<FactContext> {
  const intent = detectIntent(question);
  const prisma = getPrisma();

  switch (intent) {
    case "recent":
      return { intent, facts: await recentBallLines(matchId, 6), overNumber: null };
    case "over": {
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { currentInningsNumber: true },
      });
      const overMatch = question.toLowerCase().match(/\bover\s+(\d{1,2})\b/);
      const overNumber = overMatch ? Number(overMatch[1]) - 1 : null;
      const facts =
        overNumber !== null && match
          ? await overLines(matchId, match.currentInningsNumber, overNumber)
          : [];
      return { intent, facts, overNumber };
    }
    case "leaderboard":
      return { intent, facts: await leaderboardLines(matchId), overNumber: null };
    case "batting": {
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { currentInningsNumber: true },
      });
      const current = match?.currentInningsNumber ?? 1;
      const [first, second] = await Promise.all([
        inningsFacts(matchId, 1),
        current === 2 ? inningsFacts(matchId, 2) : Promise.resolve(null),
      ]);
      const facts = [
        ...(first?.lines ?? []),
        ...(second?.lines ?? []).filter((line) => line.startsWith("Top")),
      ];
      return { intent, facts, overNumber: null };
    }
    case "innings": {
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { currentInningsNumber: true },
      });
      const current = match?.currentInningsNumber ?? 1;
      const facts = (await inningsFacts(matchId, current)).lines;
      return { intent, facts, overNumber: null };
    }
    case "score":
    case "general":
    default:
      return { intent, facts: await matchStateLines(matchId), overNumber: null };
  }
}

const SYSTEM_PREAMBLE = [
  "You are the Krikbuzz Live match assistant answering fan questions during a live T20 cricket match.",
  "Answer ONLY from the verified facts below. Do not invent, estimate or recall any statistic that is not in the facts.",
  "If the facts do not cover the question, say that this stat is not tracked for this match.",
  "Keep the answer short (max 3 sentences), friendly and in the style of a cricket broadcast.",
].join(" ");

export async function answerQuestion(matchId: string, question: string): Promise<AskResult> {
  const context = await buildFactContext(matchId, question);

  if (context.facts.length === 0) {
    return { answer: "I don't have that stat for this match yet.", source: "facts" };
  }

  if (hasAiKey()) {
    try {
      const prompt = [
        SYSTEM_PREAMBLE,
        "",
        "Verified facts:",
        ...context.facts.map((fact) => `- ${fact}`),
        "",
        `Fan question: ${question}`,
      ].join("\n");
      const answer = await generateText(prompt, { temperature: 0.3, maxTokens: 200 });
      return { answer, source: "ai" };
    } catch {
      // Fall through to the fact-based answer below — a failed AI call must
      // never surface an error to the fan when verified facts exist.
    }
  }

  return { answer: context.facts.join("  ·  "), source: "facts" };
}
