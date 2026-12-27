/**
 * AI text generation with pluggable providers.
 *
 * Provider selection: OPENAI_API_KEY wins if set, otherwise GEMINI_API_KEY.
 * Everything goes through this module so keys never leave the backend and
 * callers don't care which provider is active.
 *
 * Response parsers are exported separately so they can be unit-tested
 * without any network access.
 */
import { AiUnavailableError } from "./errors.js";

export type AiProvider = "openai" | "gemini";

type FetchLike = typeof fetch;

export interface GenerateOptions {
  temperature?: number;
  maxTokens?: number;
  /** Injected for tests; defaults to global fetch. */
  fetchImpl?: FetchLike;
}

const REQUEST_TIMEOUT_MS = 20_000;

export function currentProvider(): AiProvider | null {
  if (process.env.OPENAI_API_KEY) return "openai";
  if (process.env.GEMINI_API_KEY) return "gemini";
  return null;
}

export function hasAiKey(): boolean {
  return currentProvider() !== null;
}

/**
 * Generates text for a prompt. Throws AiUnavailableError when no key is
 * configured and Error on upstream failures — callers decide fallbacks.
 */
export async function generateText(
  prompt: string,
  options: GenerateOptions = {},
): Promise<string> {
  const provider = currentProvider();
  if (!provider) {
    throw new AiUnavailableError("No AI provider key configured");
  }
  const fetchImpl = options.fetchImpl ?? fetch;

  if (provider === "openai") {
    return openaiGenerate(prompt, options, fetchImpl);
  }
  return geminiGenerate(prompt, options, fetchImpl);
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
