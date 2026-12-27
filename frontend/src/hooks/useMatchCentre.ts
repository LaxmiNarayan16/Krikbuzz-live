/**
 * useMatchCentre — single source of truth for the Live Match Centre page.
 *
 * Data flow:
 * 1. Bootstrap: GET match → page through GET balls → parallel chat/history,
 *    commentary and leaderboard. Only then is the WebSocket enabled.
 * 2. Realtime: WS delivers `{type:"ball", seq}` (server replays anything
 *    missed since our last fetched seq) — ball DETAILS are then fetched over
 *    REST (debounced), so persist-before-broadcast guarantees they exist.
 *    Chat/commentary events carry full payloads and merge directly.
 * 3. Reconnect: the hook reconnects with `since=<last fetched seq>` (server
 *    replays the gap) and silently refreshes REST state on every open.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  askQuestion,
  fetchBalls,
  fetchChatHistory,
  fetchCommentary,
  fetchLeaderboard,
  fetchMatch,
  postChat,
  submitPrediction,
} from "../api/client.js";
import type {
  Ball,
  BucketLabel,
  ChatMessage,
  Commentary,
  LeaderboardEntry,
  Match,
  RealtimeEvent,
} from "../api/types.js";
import { useAuth } from "../auth/AuthContext.js";
import { useRealtime, type ConnectionStatus } from "./useRealtime.js";

export type CentrePhase = "loading" | "ready" | "error";

const SYNC_DEBOUNCE_MS = 400;
const LEADERBOARD_REFRESH_MS = 15_000;

function mergeBalls(previous: Ball[], incoming: Ball[]): Ball[] {
  if (incoming.length === 0) return previous;
  const seen = new Set(previous.map((ball) => ball.seq));
  const fresh = incoming.filter((ball) => !seen.has(ball.seq));
  if (fresh.length === 0) return previous;
  return [...previous, ...fresh].sort((a, b) => a.seq - b.seq);
}

function upsertChat(previous: ChatMessage[], message: ChatMessage): ChatMessage[] {
  if (previous.some((entry) => entry.id === message.id)) return previous;
  return [...previous, message];
}

function mergeChat(previous: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map(previous.map((entry) => [entry.id, entry]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function commentaryKey(entry: Commentary): string {
  return entry.kind === "BALL" ? `ball:${entry.ballSeq}` : `sum:${entry.inningsNumber}`;
}

function upsertCommentary(previous: Commentary[], entry: Commentary): Commentary[] {
  const key = commentaryKey(entry);
  const index = previous.findIndex((item) => commentaryKey(item) === key);
  if (index === -1) return [...previous, entry];
  const next = previous.slice();
  next[index] = entry; // summaries are updated in place server-side
  return next;
}

function mergeCommentary(previous: Commentary[], incoming: Commentary[]): Commentary[] {
  let next = previous;
  for (const entry of incoming) next = upsertCommentary(next, entry);
  return next;
}

export interface MatchCentre {
  phase: CentrePhase;
  error: string | null;
  match: Match | null;
  balls: Ball[];
  chat: ChatMessage[];
  commentary: Commentary[];
  leaderboard: LeaderboardEntry[];
  connection: ConnectionStatus;
  /** Full refetch (used by the error/retry state and manual refresh). */
  reload(): Promise<void>;
  /** POST chat — throws ApiError (401 unauthenticated, 429 rate, 422 moderated). */
  sendChat(text: string): Promise<void>;
  /** POST prediction — throws ApiError (401/409/400). Refetches leaderboard. */
  placePrediction(input: { innings: number; over: number; bucket: BucketLabel }): Promise<void>;
  /** POST ask-the-match — resolves with the grounded answer. */
  ask(question: string): Promise<string>;
}

export function useMatchCentre(matchId: string): MatchCentre {
  const { token } = useAuth();

  const [phase, setPhase] = useState<CentrePhase>("loading");
  const [error, setError] = useState<string | null>(null);
  const [match, setMatch] = useState<Match | null>(null);
  const [balls, setBalls] = useState<Ball[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [commentary, setCommentary] = useState<Commentary[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);

  /** Highest ball seq we have FETCHED (reconnect `since` + sync base). */
  const lastSeqRef = useRef(0);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastLeaderboardAtRef = useRef(0);

  // -------------------------------------------------------------------------
  // Bootstrap / full reload
  // -------------------------------------------------------------------------
  const load = useCallback(async (): Promise<void> => {
    setPhase("loading");
    setError(null);
    try {
      const { match: loaded } = await fetchMatch(matchId);
      setMatch(loaded);

      // Page through every ball (500 per request).
      const all: Ball[] = [];
      let since = 0;
      for (;;) {
        const page = await fetchBalls(matchId, since);
        all.push(...page.balls);
        if (!page.hasMore || page.balls.length === 0) break;
        since = page.balls[page.balls.length - 1].seq;
      }
      setBalls(all);
      lastSeqRef.current = all.length > 0 ? all[all.length - 1].seq : loaded.lastSeq;

      const [history, feed, board] = await Promise.all([
        fetchChatHistory(matchId, 50),
        fetchCommentary(matchId, 50),
        fetchLeaderboard(matchId),
      ]);
      setChat(history.messages);
      setCommentary(feed.commentary);
      setLeaderboard(board.leaderboard);
      lastLeaderboardAtRef.current = Date.now();
      setPhase("ready");
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Failed to load the match");
      setPhase("error");
    }
  }, [matchId]);

  useEffect(() => {
    void load();
    return () => {
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    };
  }, [load]);

  // -------------------------------------------------------------------------
  // Debounced catch-up: ball details + score + throttled leaderboard
  // -------------------------------------------------------------------------
  const syncNow = useCallback(async (): Promise<void> => {
    try {
      const [page, current] = await Promise.all([
        fetchBalls(matchId, lastSeqRef.current),
        fetchMatch(matchId),
      ]);
      if (page.balls.length > 0) {
        lastSeqRef.current = page.balls[page.balls.length - 1].seq;
      }
      setBalls((previous) => mergeBalls(previous, page.balls));
      setMatch(current.match);

      const now = Date.now();
      if (now - lastLeaderboardAtRef.current >= LEADERBOARD_REFRESH_MS) {
        lastLeaderboardAtRef.current = now;
        const board = await fetchLeaderboard(matchId);
        setLeaderboard(board.leaderboard);
      }
    } catch {
      // Transient — the next ball event retries.
    }
  }, [matchId]);

  const scheduleSync = useCallback((): void => {
    if (syncTimerRef.current) return;
    syncTimerRef.current = setTimeout(() => {
      syncTimerRef.current = null;
      void syncNow();
    }, SYNC_DEBOUNCE_MS);
  }, [syncNow]);

  // -------------------------------------------------------------------------
  // Realtime events
  // -------------------------------------------------------------------------
  const handleEvent = useCallback(
    (event: RealtimeEvent): void => {
      if (event.type === "ball") {
        scheduleSync(); // details arrive via REST (debounced)
      } else if (event.type === "chat") {
        setChat((previous) => upsertChat(previous, event.message));
      } else if (event.type === "commentary") {
        setCommentary((previous) => upsertCommentary(previous, event.commentary));
      }
    },
    [scheduleSync],
  );

  /** On every socket (re)open: refresh REST state, then schedule a ball sync. */
  const catchUp = useCallback(async (): Promise<void> => {
    try {
      const [current, history, feed, board] = await Promise.all([
        fetchMatch(matchId),
        fetchChatHistory(matchId, 50),
        fetchCommentary(matchId, 50),
        fetchLeaderboard(matchId),
      ]);
      setMatch(current.match);
      setChat((previous) => mergeChat(previous, history.messages));
      setCommentary((previous) => mergeCommentary(previous, feed.commentary));
      setLeaderboard(board.leaderboard);
      lastLeaderboardAtRef.current = Date.now();
    } catch {
      // Falls back to the WS replay for balls; next open retries.
    }
    scheduleSync();
  }, [matchId, scheduleSync]);

  const realtimeStatus = useRealtime({
    matchId: phase === "ready" ? matchId : null,
    sinceRef: lastSeqRef,
    onEvent: handleEvent,
    onReconnect: () => void catchUp(),
    enabled: phase === "ready",
  });

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------
  const sendChat = useCallback(
    async (text: string): Promise<void> => {
      if (!token) throw new ApiError("Log in to join the chat", 401);
      const response = await postChat(matchId, text, token);
      setChat((previous) => upsertChat(previous, response.message));
    },
    [matchId, token],
  );

  const placePrediction = useCallback(
    async (input: { innings: number; over: number; bucket: BucketLabel }): Promise<void> => {
      if (!token) throw new ApiError("Log in to make a prediction", 401);
      await submitPrediction(matchId, input, token);
      lastLeaderboardAtRef.current = Date.now();
      const board = await fetchLeaderboard(matchId);
      setLeaderboard(board.leaderboard);
    },
    [matchId, token],
  );

  const ask = useCallback(
    async (question: string): Promise<string> => {
      const response = await askQuestion(matchId, question);
      return response.answer;
    },
    [matchId],
  );

  return {
    phase,
    error,
    match,
    balls,
    chat,
    commentary,
    leaderboard,
    connection: phase === "ready" ? realtimeStatus : "connecting",
    reload: load,
    sendChat,
    placePrediction,
    ask,
  };
}
