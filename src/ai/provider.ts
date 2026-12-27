/**
 * AI text generation with pluggable providers.
 *
 * Providers are tried as a chain — the first *configured* provider is the
 * primary one and every upstream failure falls through to the next:
 *
 *   1. OpenAI           OPENAI_API_KEY
 *   2. Neon AI Gateway  NEON_AI_GATEWAY_BASE_URL + NEON_AI_GATEWAY_TOKEN
 *                       (OpenAI-compatible; auto-activates as soon as the
 *                       Neon account has prepaid credits — no code change)
 *   3. Google Gemini    GEMINI_API_KEY
 *
 * The gateway answers 403 `paid_plan_required` on the Neon Free plan, so a
 * disabled gateway backs off for a cooldown window and Gemini keeps serving
 * traffic. Everything goes through this module so keys never leave the
 * backend and callers don't care which provider answered.
 *
 * Response parsers are exported separately so they can be unit-tested
 * without any network access.
 */
import { AiUnavailableError } from "./errors.js";

export type AiProvider = "openai" | "neon" | "gemini";

type FetchLike = typeof fetch;

export interface GenerateOptions {
  temperature?: number;
  maxTokens?: number;
  /** Injected for tests; defaults to global fetch. */
  fetchImpl?: FetchLike;
}

const REQUEST_TIMEOUT_MS = 20_000;

// ---------------------------------------------------------------------------
// Provider chain
// ---------------------------------------------------------------------------

/** Configured providers in preference order; the first one is primary. */
export function providerChain(): AiProvider[] {
  const chain: AiProvider[] = [];
  if (process.env.OPENAI_API_KEY) chain.push("openai");
  if (process.env.NEON_AI_GATEWAY_BASE_URL && process.env.NEON_AI_GATEWAY_TOKEN) {
    chain.push("neon");
  }
  if (process.env.GEMINI_API_KEY) chain.push("gemini");
  return chain;
}

export function currentProvider(): AiProvider | null {
  return providerChain()[0] ?? null;
}

export function hasAiKey(): boolean {
  return currentProvider() !== null;
}

/**
 * Generates text for a prompt. Tries each configured provider in order and
 * rethrows the last upstream error when every one fails — callers decide
 * fallbacks (facts, blocklist moderation, "AI unavailable" answers).
 * Throws AiUnavailableError when no key is configured at all.
 */
export async function generateText(
  prompt: string,
  options: GenerateOptions = {},
): Promise<string> {
  const chain = providerChain();
  if (chain.length === 0) {
    throw new AiUnavailableError("No AI provider key configured");
  }
  const fetchImpl = options.fetchImpl ?? fetch;

  let lastError: unknown = null;
  for (const provider of chain) {
    if (provider === "neon" && isGatewayCoolingDown()) continue;
    try {
      switch (provider) {
        case "openai":
          return await openaiGenerate(prompt, options, fetchImpl);
        case "neon":
          return await neonGenerate(prompt, options, fetchImpl);
        case "gemini":
          return await geminiGenerate(prompt, options, fetchImpl);
      }
    } catch (error) {
      if (provider === "neon") noteGatewayFailure(error);
      lastError = error;
    }
  }

  if (lastError) throw lastError;
  // The only provider is cooling down right now — treat as unavailable.
  throw new AiUnavailableError("AI provider temporarily unavailable");
}

// ---------------------------------------------------------------------------
// OpenAI
// ---------------------------------------------------------------------------

interface OpenAiChatResponse {
  choices?: Array<{ message?: { content?: string } }>;
}

export function parseOpenAiChatResponse(data: unknown): string {
  const text = (data as OpenAiChatResponse).choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("OpenAI returned an empty response");
  return text;
}

async function openaiGenerate(
  prompt: string,
  options: GenerateOptions,
  fetchImpl: FetchLike,
): Promise<string> {
  const response = await fetchImpl("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
      messages: [{ role: "user", content: prompt }],
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens ?? 400,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`OpenAI request failed with HTTP ${response.status}`);
  }
  return parseOpenAiChatResponse(await response.json());
}

// ---------------------------------------------------------------------------
// Neon AI Gateway (OpenAI-compatible)
// ---------------------------------------------------------------------------

const NEON_DEFAULT_MODEL = "gpt-oss-120b";
/** Chat models we prefer, best first, when NEON_AI_GATEWAY_MODEL is unset. */
const NEON_MODEL_PREFERENCE = [
  "gpt-oss-120b",
  "glm-5-3-flash",
  "meta-llama-3-3-70b-instruct",
  "deepseek-v4-1-flash-1017",
  "llama-4-maverick",
  "grok-4-6",
] as const;
/** Embedding-only models listed by /v1/models — never usable for chat. */
const NON_CHAT_MODEL = /embedding|^gte-|^bge-/;
/** Back-off window after a 401/403 (gateway not enabled on the plan yet). */
const GATEWAY_COOLDOWN_MS = 10 * 60_000;

let cachedGatewayModel: string | null = null;
let gatewayBlockedUntil = 0;

/** Test-only: clears the cached model pick and the 403 cooldown. */
export function resetNeonGatewayState(): void {
  cachedGatewayModel = null;
  gatewayBlockedUntil = 0;
}

function isGatewayCoolingDown(): boolean {
  return Date.now() < gatewayBlockedUntil;
}

/**
 * The Neon Free plan answers 403 `paid_plan_required` until prepaid credits
 * enable the gateway — back off instead of paying that penalty (and its
 * latency) on every request while the gateway stays disabled.
 */
function noteGatewayFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  if (/HTTP 40[13]/.test(message)) {
    gatewayBlockedUntil = Date.now() + GATEWAY_COOLDOWN_MS;
  }
}

function gatewayBaseUrl(): string {
  return (process.env.NEON_AI_GATEWAY_BASE_URL ?? "").replace(/\/+$/, "");
}

/**
 * Picks the chat model to use: an explicit NEON_AI_GATEWAY_MODEL override,
 * else the best chat model advertised by GET /v1/models (cached for the
 * process lifetime), else a known-good default.
 */
async function resolveGatewayModel(fetchImpl: FetchLike): Promise<string> {
  const override = process.env.NEON_AI_GATEWAY_MODEL?.trim();
  if (override) return override;
  if (cachedGatewayModel) return cachedGatewayModel;

  try {
    const response = await fetchImpl(`${gatewayBaseUrl()}/v1/models`, {
      headers: { Authorization: `Bearer ${process.env.NEON_AI_GATEWAY_TOKEN ?? ""}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) {
      const data = (await response.json()) as { data?: Array<{ id?: string }> };
      const ids = (data.data ?? [])
        .map((entry) => entry.id)
        .filter((id): id is string => Boolean(id));
      const pick =
        NEON_MODEL_PREFERENCE.find((model) => ids.includes(model)) ??
        ids.find((id) => !NON_CHAT_MODEL.test(id));
      if (pick) {
        cachedGatewayModel = pick;
        return pick;
      }
    }
  } catch {
    // Model list unreachable — fall through to the default name below.
  }
  return NEON_DEFAULT_MODEL;
}

async function neonGenerate(
  prompt: string,
  options: GenerateOptions,
  fetchImpl: FetchLike,
): Promise<string> {
  const model = await resolveGatewayModel(fetchImpl);
  const response = await fetchImpl(`${gatewayBaseUrl()}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.NEON_AI_GATEWAY_TOKEN ?? ""}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: prompt }],
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens ?? 400,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    let reason = "";
    try {
      const body = await response.text();
      const match = body.match(/"unavailable_reason"\s*:\s*"([^"]+)"/);
      if (match) reason = ` (${match[1]})`;
    } catch {
      // Body unavailable — the status alone is enough.
    }
    throw new Error(`Neon AI Gateway request failed with HTTP ${response.status}${reason}`);
  }

  try {
    return parseOpenAiChatResponse(await response.json());
  } catch {
    throw new Error("Neon AI Gateway returned an empty response");
  }
}

// ---------------------------------------------------------------------------
// Google Gemini
// ---------------------------------------------------------------------------

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
}

export function parseGeminiResponse(data: unknown): string {
  const parts = (data as GeminiResponse).candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .map((part) => part.text ?? "")
    .join("")
    .trim();
  if (!text) throw new Error("Gemini returned an empty response");
  return text;
}

async function geminiGenerate(
  prompt: string,
  options: GenerateOptions,
  fetchImpl: FetchLike,
): Promise<string> {
  const model = process.env.GEMINI_MODEL ?? "gemini-flash-lite-latest";
  const response = await fetchImpl(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": process.env.GEMINI_API_KEY ?? "",
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: options.temperature ?? 0.7,
          maxOutputTokens: options.maxTokens ?? 400,
        },
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  );

  if (!response.ok) {
    throw new Error(`Gemini request failed with HTTP ${response.status}`);
  }
  return parseGeminiResponse(await response.json());
}
