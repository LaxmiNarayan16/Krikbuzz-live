import { act, renderHook } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RealtimeEvent } from "../api/types.js";
import {
  useRealtime,
  type SocketFactory,
  type SocketLike,
} from "./useRealtime.js";

/** Scriptable WebSocket stand-in. */
class FakeSocket implements SocketLike {
  readyState = 0; // CONNECTING
  closeCalled = false;
  url: string;
  private readonly listeners: Record<string, ((event: never) => void)[]> = {
    open: [],
    message: [],
    close: [],
    error: [],
  };

  constructor(url: string) {
    this.url = url;
  }

  close(): void {
    this.closeCalled = true;
    this.readyState = 3;
  }

  addEventListener(type: string, listener: (event: never) => void): void {
    this.listeners[type]?.push(listener);
  }

  emitOpen(): void {
    this.readyState = 1;
    for (const listener of this.listeners.open) listener(undefined as never);
  }

  emitMessage(data: unknown): void {
    for (const listener of this.listeners.message) {
      listener({ data: JSON.stringify(data) } as never);
    }
  }

  emitClose(code: number): void {
    this.readyState = 3;
    for (const listener of this.listeners.close) listener({ code } as never);
  }
}

describe("useRealtime", () => {
  let sockets: FakeSocket[];
  const factory: SocketFactory = (url) => {
    const socket = new FakeSocket(url);
    sockets.push(socket);
    return socket;
  };

  beforeEach(() => {
    sockets = [];
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(overrides: { matchId?: string | null; since?: number } = {}) {
    const onEvent = vi.fn<(event: RealtimeEvent) => void>();
    const onReconnect = vi.fn();
    const result = renderHook(() => {
      const sinceRef = useRef(overrides.since ?? 0);
      const status = useRealtime({
        matchId: overrides.matchId === undefined ? "demo" : overrides.matchId,
        sinceRef,
        onEvent,
        onReconnect,
        createSocket: factory,
      });
      return { status, onEvent, onReconnect };
    });
    return result;
  }

  it("connects with the current since value and starts in 'connecting'", () => {
    const { result } = setup({ since: 42 });
    expect(result.current.status).toBe("connecting");
    expect(sockets).toHaveLength(1);
    expect(sockets[0].url).toContain("matchId=demo");
    expect(sockets[0].url).toContain("since=42");
  });

  it("reports 'live' on open and delivers parsed events", () => {
    const { result } = setup();
    act(() => sockets[0].emitOpen());
    expect(result.current.status).toBe("live");

    act(() => sockets[0].emitMessage({ type: "ball", seq: 7 }));
    expect(result.current.onEvent).toHaveBeenCalledWith({ type: "ball", seq: 7 });

    act(() => sockets[0].emitMessage("not json"));
    expect(result.current.onEvent).toHaveBeenCalledTimes(1); // malformed frames ignored
  });

  it("calls onReconnect on every open (catch-up hook)", async () => {
    const { result } = setup();
    act(() => sockets[0].emitOpen());
    expect(result.current.onReconnect).toHaveBeenCalledTimes(1);
    act(() => sockets[0].emitClose(1006));
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    act(() => sockets[1].emitOpen());
    expect(result.current.onReconnect).toHaveBeenCalledTimes(2);
  });

  it("reconnects with backoff after an abnormal close", () => {
    const { result } = setup({ since: 10 });
    act(() => sockets[0].emitOpen());
    expect(result.current.status).toBe("live");

    act(() => sockets[0].emitClose(1006));
    expect(result.current.status).toBe("reconnecting");
    expect(sockets).toHaveLength(1); // not yet — waiting for backoff

    act(() => vi.advanceTimersByTime(600)); // first backoff is 500ms
    expect(sockets).toHaveLength(2);
    expect(sockets[1].url).toContain("since=10"); // resume from last known seq
  });

  it("stops retrying on fatal application close codes", () => {
    const { result } = setup();
    act(() => sockets[0].emitOpen());
    act(() => sockets[0].emitClose(4404));
    expect(result.current.status).toBe("offline");

    act(() => vi.advanceTimersByTime(60_000));
    expect(sockets).toHaveLength(1); // never retried
  });

  it("does not connect while disabled (match still loading)", () => {
    setup({ matchId: null });
    expect(sockets).toHaveLength(0);
  });

  it("closes the socket on unmount", () => {
    const { unmount } = setup();
    act(() => sockets[0].emitOpen());
    unmount();
    expect(sockets[0].closeCalled).toBe(true);
  });

  it("reconnects forever with a capped backoff", () => {
    setup();
    act(() => sockets[0].emitOpen());
    // 8 abnormal closes → backoff caps at 10s, never throws or gives up.
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const index = sockets.length - 1;
      act(() => sockets[index].emitClose(1006));
      act(() => vi.advanceTimersByTime(10_000));
    }
    expect(sockets).toHaveLength(9);
  });
});
