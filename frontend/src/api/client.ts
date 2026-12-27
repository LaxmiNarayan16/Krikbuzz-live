/**
 * Minimal typed fetch client for the Krikbuzz API.
 *
 * - Base URL: `VITE_API_URL` (production) or same-origin (dev, Vite proxy).
 * - Auth: Bearer token passed per call (kept in AuthContext, not here).
 * - Errors: non-2xx responses become `ApiError` with the server's message.
 */
import type {
  AuthResponse,
  BallsResponse,
  BucketLabel,
  ChatHistoryResponse,
  CommentaryResponse,
  LeaderboardResponse,
  Match,
  PublicUser,
} from "./types.js";

export class ApiError extends Error {
  readonly status: number;
  readonly retryAfterSec: number | null;

  constructor(message: string, status: number, retryAfterSec: number | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

/** API origin: empty string = same-origin (dev proxy / same-domain deploy). */
export const API_BASE: string = (import.meta.env.VITE_API_URL as string | undefined) ?? "";

/** Absolute REST URL for a path like `/api/matches`. */
export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

/**
 * WebSocket URL derived from the API base:
 * - empty base → same origin (`ws(s)://<page host>`, dev proxy handles it)
 * - `https://api.example.com` → `wss://api.example.com`
 */
export function wsUrl(matchId: string, since: number | null): string {
  let base: string;
  if (API_BASE) {
    const url = new URL(API_BASE);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.pathname = "/ws";
    url.search = "";
    base = url.toString();
  } else {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    base = `${protocol}//${window.location.host}/ws`;
  }
  const params = new URLSearchParams({ matchId });
  if (since !== null) params.set("since", String(since));
  return `${base}?${params.toString()}`;
}

interface RequestOptions {
  method?: "GET" | "POST";
  body?: unknown;
  token?: string | null;
  signal?: AbortSignal;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, token, signal } = options;

  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers["Authorization"] = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch {
    throw new ApiError("Network error — is the API reachable?", 0);
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      // Non-JSON error body — keep the generic message.
    }
    if (payload && typeof payload === "object" && "error" in payload) {
      const error = (payload as { error: unknown }).error;
      if (typeof error === "string") message = error;
    }
    const retryAfter = response.headers.get("Retry-After");
    throw new ApiError(
      message,
      response.status,
      retryAfter !== null ? Number(retryAfter) : null,
    );
  }

  return (await response.json()) as T;
}

// ---------------------------------------------------------------------------
// Endpoints (contract table in README)
// ---------------------------------------------------------------------------

export function fetchMatches(signal?: AbortSignal): Promise<{ matches: Match[] }> {
  return request("/api/matches", { signal });
}

export function fetchMatch(id: string, signal?: AbortSignal): Promise<{ match: Match }> {
  return request(`/api/matches/${encodeURIComponent(id)}`, { signal });
}

export function fetchBalls(
  id: string,
  since: number,
  signal?: AbortSignal,
): Promise<BallsResponse> {
  return request(`/api/matches/${encodeURIComponent(id)}/balls?since=${since}`, { signal });
}

export function signup(input: {
  email: string;
  username: string;
  password: string;
}): Promise<AuthResponse> {
  return request("/api/auth/signup", { method: "POST", body: input });
}

export function login(input: { email: string; password: string }): Promise<AuthResponse> {
  return request("/api/auth/login", { method: "POST", body: input });
}

export function submitPrediction(
  matchId: string,
  input: { innings: number; over: number; bucket: BucketLabel },
  token: string,
): Promise<unknown> {
  return request(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
    method: "POST",
    body: input,
    token,
  });
}

export function fetchLeaderboard(
  matchId: string,
  signal?: AbortSignal,
): Promise<LeaderboardResponse> {
  return request(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`, { signal });
}

export function fetchChatHistory(
  matchId: string,
  limit = 50,
  signal?: AbortSignal,
): Promise<ChatHistoryResponse> {
  return request(`/api/matches/${encodeURIComponent(matchId)}/chat?limit=${limit}`, { signal });
}

export function postChat(
  matchId: string,
  text: string,
  token: string,
): Promise<{ message: ChatMessageResponse }> {
  return request(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
    method: "POST",
    body: { text },
    token,
  });
}

type ChatMessageResponse = ChatHistoryResponse["messages"][number];

export function askQuestion(
  matchId: string,
  question: string,
  signal?: AbortSignal,
): Promise<{ answer: string }> {
  return request(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
    method: "POST",
    body: { question },
    signal,
  });
}

export function fetchCommentary(
  matchId: string,
  limit = 50,
  signal?: AbortSignal,
): Promise<CommentaryResponse> {
  return request(`/api/matches/${encodeURIComponent(matchId)}/commentary?limit=${limit}`, {
    signal,
  });
}

export type { PublicUser };
