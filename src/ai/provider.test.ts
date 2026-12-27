import { afterEach, describe, expect, it } from "vitest";
import {
  currentProvider,
  generateText,
  parseGeminiResponse,
  parseOpenAiChatResponse,
} from "./provider.js";
import { AiUnavailableError } from "./errors.js";

const AI_ENV_KEYS = [
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "OPENAI_MODEL",
  "GEMINI_MODEL",
] as const;
const saved: Record<string, string | undefined> = {};

afterEach(() => {
  for (const key of AI_ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
    delete saved[key];
  }
});

function setEnv(key: (typeof AI_ENV_KEYS)[number], value: string | undefined): void {
  saved[key] = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("currentProvider", () => {
  it("returns null with no keys", () => {
    setEnv("OPENAI_API_KEY", undefined);
    setEnv("GEMINI_API_KEY", undefined);
    expect(currentProvider()).toBeNull();
  });

  it("prefers OpenAI when both keys are set", () => {
    setEnv("OPENAI_API_KEY", "sk-test");
    setEnv("GEMINI_API_KEY", "gemini-test");
    expect(currentProvider()).toBe("openai");
  });

  it("uses Gemini when only its key is set", () => {
    setEnv("OPENAI_API_KEY", undefined);
    setEnv("GEMINI_API_KEY", "gemini-test");
    expect(currentProvider()).toBe("gemini");
  });
});

describe("generateText", () => {
  it("throws AiUnavailableError without any key", async () => {
    setEnv("OPENAI_API_KEY", undefined);
    setEnv("GEMINI_API_KEY", undefined);
    await expect(generateText("hi")).rejects.toBeInstanceOf(AiUnavailableError);
  });

  it("calls OpenAI and returns the message content", async () => {
    setEnv("OPENAI_API_KEY", "sk-test");
    setEnv("OPENAI_MODEL", undefined);
    let calledUrl = "";
    const fetchImpl = (async (url: string | URL | Request) => {
      calledUrl = String(url);
      return jsonResponse({
        choices: [{ message: { content: "  Hello from OpenAI  " } }],
      });
    }) as unknown as typeof fetch;

    const text = await generateText("hi", { fetchImpl });
    expect(text).toBe("Hello from OpenAI");
    expect(calledUrl).toContain("api.openai.com/v1/chat/completions");
  });

  it("throws on OpenAI HTTP errors", async () => {
    setEnv("OPENAI_API_KEY", "sk-test");
    const fetchImpl = (async () => jsonResponse({}, 401)) as unknown as typeof fetch;
    await expect(generateText("hi", { fetchImpl })).rejects.toThrow(/HTTP 401/);
  });

  it("throws when OpenAI returns no content", async () => {
    setEnv("OPENAI_API_KEY", "sk-test");
    const fetchImpl = (async () => jsonResponse({ choices: [] })) as unknown as typeof fetch;
    await expect(generateText("hi", { fetchImpl })).rejects.toThrow(/empty response/);
  });

  it("calls Gemini with the API key header and joins parts", async () => {
    setEnv("OPENAI_API_KEY", undefined);
    setEnv("GEMINI_API_KEY", "gemini-test");
    setEnv("GEMINI_MODEL", undefined);
    let calledUrl = "";
    let calledKey = "";
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calledUrl = String(url);
      calledKey = String(
        (init?.headers as Record<string, string> | undefined)?.["x-goog-api-key"] ?? "",
      );
      return jsonResponse({
        candidates: [{ content: { parts: [{ text: "Part one " }, { text: "part two" }] } }],
      });
    }) as unknown as typeof fetch;

    const text = await generateText("hi", { fetchImpl });
    expect(text).toBe("Part one part two");
    expect(calledUrl).toContain("generativelanguage.googleapis.com");
    expect(calledUrl).toContain(":generateContent");
    expect(calledKey).toBe("gemini-test");
  });

  it("throws when Gemini returns no candidates", async () => {
    setEnv("OPENAI_API_KEY", undefined);
    setEnv("GEMINI_API_KEY", "gemini-test");
    const fetchImpl = (async () => jsonResponse({ candidates: [] })) as unknown as typeof fetch;
    await expect(generateText("hi", { fetchImpl })).rejects.toThrow(/empty response/);
  });
});

describe("response parsers", () => {
  it("parses OpenAI chat responses", () => {
    expect(parseOpenAiChatResponse({ choices: [{ message: { content: "answer" } }] })).toBe(
      "answer",
    );
    expect(() => parseOpenAiChatResponse({ choices: [] })).toThrow(/empty/);
  });

  it("parses Gemini responses", () => {
    expect(
      parseGeminiResponse({ candidates: [{ content: { parts: [{ text: "hi" }] } }] }),
    ).toBe("hi");
    expect(() => parseGeminiResponse({})).toThrow(/empty/);
  });
});
