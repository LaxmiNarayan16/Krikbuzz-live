/**
 * Chat moderation.
 *
 * Uses the OpenAI Moderations API when OPENAI_API_KEY is configured;
 * otherwise (or if the API call fails) falls back to a local blocklist so
 * moderation is always enforced — a failed upstream never means an
 * unmoderated message gets through.
 */
import type { Logger } from "../config/logger.js";

export interface ModerationResult {
  approved: boolean;
  reason: string | null;
  source: "openai" | "blocklist";
}

// Local fallback blocklist: common profanity (Latin + Indian-English abuse
// typical in cricket fan chat). The OpenAI path covers the rest.
const BLOCKLIST = [
  "fuck",
  "fucking",
  "fucker",
  "fucked",
  "shit",
  "shitty",
  "bullshit",
  "bitch",
  "bastard",
  "asshole",
  "cunt",
  "dickhead",
  "whore",
  "slut",
  "prick",
  "wanker",
  "gandu",
  "chutiya",
  "bhosdi",
  "randi",
  "madarchod",
  "haramkhor",
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const BLOCKLIST_PATTERN = new RegExp(
  `\\b(?:${BLOCKLIST.map(escapeRegExp).join("|")})\\b`,
  "i",
);

export function blocklistModeration(text: string): ModerationResult {
  if (BLOCKLIST_PATTERN.test(text)) {
    return {
      approved: false,
      reason: "Message contains inappropriate language",
      source: "blocklist",
    };
  }
  return { approved: true, reason: null, source: "blocklist" };
}

interface OpenAiModerationResponse {
  results?: Array<{ flagged?: boolean }>;
}

export async function moderateText(text: string, logger: Logger): Promise<ModerationResult> {
  const apiKey = process.env.OPENAI_API_KEY;

  if (apiKey) {
    try {
      const response = await fetch("https://api.openai.com/v1/moderations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ model: "text-moderation-latest", input: text }),
      });

      if (response.ok) {
        const data = (await response.json()) as OpenAiModerationResponse;
        const flagged = data.results?.[0]?.flagged === true;
        return flagged
          ? {
              approved: false,
              reason: "Message was flagged as inappropriate",
              source: "openai",
            }
          : { approved: true, reason: null, source: "openai" };
      }
      logger.warn(
        { status: response.status },
        "openai moderation HTTP error — falling back to blocklist",
      );
    } catch (error) {
      logger.warn({ err: error }, "openai moderation failed — falling back to blocklist");
    }
  }

  return blocklistModeration(text);
}
