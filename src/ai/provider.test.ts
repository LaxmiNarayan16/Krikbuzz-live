import { afterEach, describe, expect, it } from "vitest";
import {
  currentProvider,
  generateText,
  parseGeminiResponse,
  parseOpenAiChatResponse,
  resetNeonGatewayState,
} from "./provider.js";
import { AiUnavailableError } from "./errors.js";

const AI_ENV_KEYS = [
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "OPENAI_MODEL",
  "GEMINI_MODEL",
  "NEON_AI_GATEWAY_BASE_URL",
  "NEON_AI_GATEWAY_TOKEN",
  "NEON_AI_GATEWAY_MODEL",
] as const;
const saved: Record<string, string | undefined> = {};

afterEach(() => {
  for (const key of AI_ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
    delete saved[key];
  }
  resetNeonGatewayState();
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

  it("uses the Neon AI Gateway when only it is configured", () => {
    setEnv("OPENAI_API_KEY", undefined);
    setEnv("GEMINI_API_KEY", undefined);
    setEnv("NEON_AI_GATEWAY_BASE_URL", "https://gw.example.com");
    setEnv("NEON_AI_GATEWAY_TOKEN", "nt_test");
    expect(currentProvider()).toBe("neon");
  });

  it("keeps OpenAI ahead of the gateway when both are configured", () => {
    setEnv("OPENAI_API_KEY", "sk-test");
    setEnv("GEMINI_API_KEY", "gemini-test");
    setEnv("NEON_AI_GATEWAY_BASE_URL", "https://gw.example.com");
    setEnv("NEON_AI_GATEWAY_TOKEN", "nt_test");
    expect(currentProvider()).toBe("openai");
  });

  it("ignores the gateway without both base URL and token", () => {
    setEnv("OPENAI_API_KEY", undefined);
    setEnv("GEMINI_API_KEY", undefined);
    setEnv("NEON_AI_GATEWAY_BASE_URL", "https://gw.example.com");
    setEnv("NEON_AI_GATEWAY_TOKEN", undefined);
    expect(currentProvider()).toBeNull();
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

  it("posts to the gateway with the NEON_AI_GATEWAY_MODEL override", async () => {
    setEnv("OPENAI_API_KEY", undefined);
    setEnv("GEMINI_API_KEY", undefined);
    setEnv("NEON_AI_GATEWAY_BASE_URL", "https://gw.example.com");
    setEnv("NEON_AI_GATEWAY_TOKEN", "nt_test");
    setEnv("NEON_AI_GATEWAY_MODEL", "my-model");

    let calledUrl = "";
    let calledAuth = "";
    let sentBody: Record<string, unknown> = {};
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calledUrl = String(url);
      calledAuth = String(
        (init?.headers as Record<string, string> | undefined)?.["Authorization"] ?? "",
      );
      sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse({ choices: [{ message: { content: "  Hello from gateway  " } }] });
    }) as unknown as typeof fetch;

    const text = await generateText("hi", { fetchImpl });
    expect(text).toBe("Hello from gateway");
    expect(calledUrl).toBe("https://gw.example.com/v1/chat/completions");
    expect(calledAuth).toBe("Bearer nt_test");
    expect(sentBody.model).toBe("my-model");
  });

  it("resolves the model from /v1/models when no override is set", async () => {
    setEnv("OPENAI_API_KEY", undefined);
    setEnv("GEMINI_API_KEY", undefined);
    setEnv("NEON_AI_GATEWAY_BASE_URL", "https://gw.example.com");
    setEnv("NEON_AI_GATEWAY_TOKEN", "nt_test");
    setEnv("NEON_AI_GATEWAY_MODEL", undefined);

    const urls: string[] = [];
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      urls.push(String(url));
      if (String(url).endsWith("/v1/models")) {
        return jsonResponse({
          data: [{ id: "qwen3-embedding-0-6b" }, { id: "kimi-k3" }, { id: "gpt-oss-120b" }],
        });
      }
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return jsonResponse({ choices: [{ message: { content: "ok" } }] });
    }) as unknown as typeof fetch;

    const text = await generateText("hi", { fetchImpl });
    expect(text).toBe("ok");
    expect(urls[0]).toBe("https://gw.example.com/v1/models");
    // preference order wins over list order, embeddings are never picked
    expect(bodies[0]?.model).toBe("gpt-oss-120b");
  });

  it("falls back to Gemini when the gateway rejects the request", async () => {
    setEnv("OPENAI_API_KEY", undefined);
    setEnv("GEMINI_API_KEY", "gemini-test");
    setEnv("GEMINI_MODEL", undefined);
    setEnv("NEON_AI_GATEWAY_BASE_URL", "https://gw.example.com");
    setEnv("NEON_AI_GATEWAY_TOKEN", "nt_test");
    setEnv("NEON_AI_GATEWAY_MODEL", "gpt-oss-120b");

    const urls: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      const target = String(url);
      urls.push(target);
      if (target.startsWith("https://gw.example.com")) {
        return new Response(
          JSON.stringify({
            error: {
              message: "AI Gateway is not enabled on this account's current plan.",
              unavailable_reason: "paid_plan_required",
            },
          }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        );
      }
      return jsonResponse({ candidates: [{ content: { parts: [{ text: "from gemini" }] } }] });
    }) as unknown as typeof fetch;

    const text = await generateText("hi", { fetchImpl });
    expect(text).toBe("from gemini");
    expect(urls.some((u) => u.includes("gw.example.com/v1/chat/completions"))).toBe(true);
    expect(urls.some((u) => u.includes("generativelanguage.googleapis.com"))).toBe(true);
  });

  it("cools down after a gateway 403 so Gemini serves directly", async () => {
    setEnv("OPENAI_API_KEY", undefined);
    setEnv("GEMINI_API_KEY", "gemini-test");
    setEnv("GEMINI_MODEL", undefined);
    setEnv("NEON_AI_GATEWAY_BASE_URL", "https://gw.example.com");
    setEnv("NEON_AI_GATEWAY_TOKEN", "nt_test");
    setEnv("NEON_AI_GATEWAY_MODEL", "gpt-oss-120b");

    let gatewayCalls = 0;
    let geminiCalls = 0;
    const fetchImpl = (async (url: string | URL | Request) => {
      const target = String(url);
      if (target.startsWith("https://gw.example.com")) {
        gatewayCalls += 1;
        return new Response(
          JSON.stringify({ error: { unavailable_reason: "paid_plan_required" } }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        );
      }
      geminiCalls += 1;
      return jsonResponse({ candidates: [{ content: { parts: [{ text: "from gemini" }] } }] });
    }) as unknown as typeof fetch;

    expect(await generateText("hi", { fetchImpl })).toBe("from gemini");
    expect(await generateText("hi", { fetchImpl })).toBe("from gemini");
    expect(gatewayCalls).toBe(1); // first call tripped the cooldown
    expect(geminiCalls).toBe(2);
  });

  it("rethrows the gateway error when it is the only provider", async () => {
    setEnv("OPENAI_API_KEY", undefined);
    setEnv("GEMINI_API_KEY", undefined);
    setEnv("NEON_AI_GATEWAY_BASE_URL", "https://gw.example.com");
    setEnv("NEON_AI_GATEWAY_TOKEN", "nt_test");
    setEnv("NEON_AI_GATEWAY_MODEL", "gpt-oss-120b");

    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          error: { message: "not enabled", unavailable_reason: "paid_plan_required" },
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      )) as unknown as typeof fetch;

    await expect(generateText("hi", { fetchImpl })).rejects.toThrow(
      /HTTP 403 \(paid_plan_required\)/,
    );
  });

  it("throws when the gateway returns no content", async () => {
    setEnv("OPENAI_API_KEY", undefined);
    setEnv("GEMINI_API_KEY", undefined);
    setEnv("NEON_AI_GATEWAY_BASE_URL", "https://gw.example.com");
    setEnv("NEON_AI_GATEWAY_TOKEN", "nt_test");
    setEnv("NEON_AI_GATEWAY_MODEL", "gpt-oss-120b");

    const fetchImpl = (async () => jsonResponse({ choices: [] })) as unknown as typeof fetch;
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
