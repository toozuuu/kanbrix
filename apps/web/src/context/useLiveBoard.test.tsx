// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { useLiveRefresh } from "../lib/useWebSocket";
import { useLiveBoard } from "./useLiveBoard";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("keeps polling while repeated socket failures back off to one attempt per minute", () => {
  vi.useFakeTimers();
  const sockets: FailedSocket[] = [];
  class FailedSocket {
    static OPEN = 1;
    readyState = 3;
    onclose?: () => void;
    close() { this.onclose?.(); }
    constructor() { sockets.push(this); }
  }
  vi.stubGlobal("WebSocket", FailedSocket);
  const refresh = vi.fn();
  const { unmount } = renderHook(() => useLiveRefresh("/api/v1/notifications/live", "viewer", refresh));

  vi.advanceTimersByTime(0);
  for (const delay of [500, 1000, 2000, 4000, 8000, 16000, 32000]) {
    sockets[sockets.length - 1].close();
    vi.advanceTimersByTime(delay);
  }
  expect(sockets).toHaveLength(8);
  sockets[sockets.length - 1].close();

  const polls = refresh.mock.calls.length;
  vi.advanceTimersByTime(59_999);
  expect(sockets).toHaveLength(8);
  expect(refresh.mock.calls.length).toBeGreaterThan(polls);
  vi.advanceTimersByTime(1);
  expect(sockets).toHaveLength(9);
  unmount();
});

it("coalesces board changes, reconnects, and stops listening after leaving", () => {
  vi.useFakeTimers();
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    static OPEN = 1;
    readyState = 0;
    onmessage?: () => void;
    onclose?: () => void;
    close = vi.fn(() => this.onclose?.());
    constructor(readonly url: URL) { sockets.push(this); }
  }
  vi.stubGlobal("WebSocket", FakeSocket);
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const { unmount } = renderHook(() => useLiveBoard("alpha", "viewer"), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  vi.advanceTimersByTime(0);
  expect(sockets[0].url.pathname).toBe("/api/v1/projects/alpha/live");
  sockets[0].onmessage?.();
  sockets[0].onmessage?.();
  vi.advanceTimersByTime(80);
  expect(invalidate).toHaveBeenCalledTimes(2);
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["board-issues", "viewer", "alpha"] });
  sockets[0].close();
  vi.advanceTimersByTime(500);
  expect(sockets).toHaveLength(2);
  vi.advanceTimersByTime(10_000);
  expect(invalidate).toHaveBeenCalledTimes(4);
  sockets[1].onmessage?.();
  unmount();
  vi.advanceTimersByTime(2000);
  expect(sockets[1].close).toHaveBeenCalledOnce();
  expect(sockets).toHaveLength(2);
  expect(invalidate).toHaveBeenCalledTimes(4);
});

it("parses presence JSON frames without triggering board refresh", () => {
  vi.useFakeTimers();
  const sockets: FakePresenceSocket[] = [];
  class FakePresenceSocket {
    static OPEN = 1;
    readyState = 1;
    onmessage?: (event?: MessageEvent) => void;
    onclose?: () => void;
    close = vi.fn();
    constructor(readonly url: URL) { sockets.push(this); }
  }
  vi.stubGlobal("WebSocket", FakePresenceSocket);
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const { result, unmount } = renderHook(() => useLiveBoard("alpha", "viewer"), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  act(() => {
    vi.advanceTimersByTime(0);
    sockets[0].onmessage?.({
      data: JSON.stringify({
        type: "presence",
        users: [{ id: "u1", name: "Ada Lovelace", avatar_url: null }],
      }),
    } as MessageEvent);
    vi.advanceTimersByTime(100);
  });

  expect(invalidate).not.toHaveBeenCalled();
  expect(result.current).toEqual([{ id: "u1", name: "Ada Lovelace", avatar_url: null }]);
  unmount();
});
