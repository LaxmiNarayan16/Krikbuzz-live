/**
 * WebSocket subscription for a match: connects with `since` (missed-ball
 * replay is handled server-side), reconnects with exponential backoff, and
 * reports a user-facing connection status.
 *
 * The socket factory is injectable for deterministic tests.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { wsUrl } from "../api/client.js";
import type { RealtimeEvent } from "../api/types.js";

export type ConnectionStatus = "connecting" | "live" | "reconnecting" | "offline";

/** Minimal browser-WebSocket surface (structural subset). */
export interface SocketLike {
  readyState: number;
  close(): void;
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  addEventListener(type: "close", listener: (event: { code: number }) => void): void;
  addEventListener(type: "error", listener: () => void): void;
}

export type SocketFactory = (url: string) => SocketLike;

/** Close codes that must NOT be retried (client-side fault). */
const FATAL_CLOSE_CODES = new Set([4400, 4403, 4404]);

const INITIAL_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 10_000;

/** Module-level so the default factory keeps a stable identity across renders. */
const defaultSocketFactory: SocketFactory = (url) =>
  new WebSocket(url) as unknown as SocketLike;

interface UseRealtimeOptions {
  /** null/empty disables the connection (e.g. while the match loads). */
  matchId: string | null;
  /** Live seq tracker — the reconnect uses it as `since` for server replay. */
  sinceRef: RefObject<number>;
  onEvent(event: RealtimeEvent): void;
  /** Fires on every (re)open — the page refetches REST state to catch up. */
  onReconnect?(): void;
  enabled?: boolean;
  createSocket?: SocketFactory;
}

export function useRealtime(options: UseRealtimeOptions): ConnectionStatus {
  const {
    matchId,
    sinceRef,
    onEvent,
    onReconnect,
    enabled = true,
    createSocket = defaultSocketFactory,
  } = options;

  const [status, setStatus] = useState<ConnectionStatus>("connecting");

  // Latest callbacks without tearing down the socket on every render.
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const onReconnectRef = useRef(onReconnect);
  onReconnectRef.current = onReconnect;

  const hasConnectedRef = useRef(false);

  useEffect(() => {
    if (!matchId || !enabled) {
      setStatus("offline");
      return;
    }

    let disposed = false;
    let socket: SocketLike | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const connect = (): void => {
      if (disposed) return;
      setStatus(hasConnectedRef.current ? "reconnecting" : "connecting");

      socket = createSocket(wsUrl(matchId, sinceRef.current));

      socket.addEventListener("open", () => {
        if (disposed) return;
        hasConnectedRef.current = true;
        attempt = 0;
        setStatus("live");
        onReconnectRef.current?.();
      });

      socket.addEventListener("message", (event) => {
        if (disposed) return;
        try {
          const parsed = JSON.parse(String(event.data)) as RealtimeEvent;
          if (parsed && typeof parsed.type === "string") {
            onEventRef.current(parsed);
          }
        } catch {
          // Ignore malformed frames — the next event will arrive regardless.
        }
      });

      socket.addEventListener("close", (event) => {
        if (disposed) return;
        socket = null;
        if (FATAL_CLOSE_CODES.has(event.code)) {
          setStatus("offline");
          return;
        }
        attempt += 1;
        const delay = Math.min(INITIAL_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS);
        setStatus("reconnecting");
        retryTimer = setTimeout(connect, delay);
      });

      socket.addEventListener("error", () => {
        // The close event drives reconnection; nothing to do here.
      });
    };

    connect();

    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      socket?.close();
    };
  }, [matchId, enabled, sinceRef, createSocket]);

  return status;
}
