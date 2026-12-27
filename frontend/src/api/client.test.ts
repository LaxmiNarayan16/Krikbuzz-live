import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiUrl, fetchBalls, login, postChat, wsUrl } from "./client.js";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(payload: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

describe("apiUrl", () => {
  it("is same-origin when VITE_API_URL is unset", () => {
    expect(apiUrl("/api/health")).toBe("/api/health");
  });
});

describe("wsUrl", () => {
  it("builds a same-origin ws URL with matchId and since", () => {
    expect(wsUrl("demo", 12)).toBe(
      `${window.location.protocol === "https:" ? "wss" : "ws"}://${
        window.location.host
      }/ws?matchId=demo&since=12`,
    );
  });

  it("omits since for a live-only subscription", () => {
    expect(wsUrl("demo", null)).toContain("/ws?matchId=demo");
    expect(wsUrl("demo", null)).not.toContain("since=");
  });
});

describe("request errors", () => {
  it("throws ApiError with the server message and status", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: "Invalid email or password" }, { status: 401 }),
    );
    await expect(login({ email: "a@b.c", password: "x" })).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
      message: "Invalid email or password",
    });
  });

  it("captures Retry-After for 429 responses", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: "Rate limit exceeded" }, { status: 429, headers: { "Retry-After": "7" } }),
    );
    const error = await postChat("demo", "hi", "token").catch((e: ApiError) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(429);
    expect((error as ApiError).retryAfterSec).toBe(7);
  });

  it("maps network failures to status 0", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const error = await fetchBalls("demo", 0).catch((e: ApiError) => e);
    expect((error as ApiError).status).toBe(0);
    expect((error as ApiError).message).toContain("Network error");
  });

  it("falls back to a generic message for non-JSON error bodies", async () => {
    fetchMock.mockResolvedValueOnce(new Response("oops", { status: 500 }));
    const error = await fetchBalls("demo", 0).catch((e: ApiError) => e);
    expect((error as ApiError).status).toBe(500);
    expect((error as ApiError).message).toBe("Request failed (500)");
  });
});

describe("request shaping", () => {
  it("sends JSON bodies and Bearer auth when provided", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ matchId: "demo", messages: [] }));
    await postChat("demo", "hello", "jwt-token");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/matches/demo/chat");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ text: "hello" }));
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer jwt-token");
  });

  it("encodes the match id in the path", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ balls: [], hasMore: false, lastSeq: 0 }));
    await fetchBalls("weird id", 3);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/matches/weird%20id/balls?since=3");
  });
});
