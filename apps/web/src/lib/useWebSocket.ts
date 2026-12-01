import { useEffect, useRef } from "react";
import { onUnauthorized } from "./api";
import type { PresenceUser } from "../types";

const AUTH_CLOSE_CODES = new Set([1008, 4401, 4403]);
const MAX_RECONNECT_ATTEMPTS = 20;

export function useLiveRefresh(
  path: string | undefined,
  user: string | undefined,
  refresh: () => void,
  onPresence?: (users: PresenceUser[]) => void,
) {
  const onRefresh = useRef(refresh);
  useEffect(() => { onRefresh.current = refresh; }, [refresh]);
  const onPresenceRef = useRef(onPresence);
  useEffect(() => { onPresenceRef.current = onPresence; }, [onPresence]);

  useEffect(() => {
    if (!path || !user) return;
    const url = new URL(path, location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    let disposed = false;
    let retryDelay = 500;
    let reconnectAttempts = 0;
    let socket: WebSocket | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;

    function stop() {
      disposed = true;
      clearTimeout(retryTimer);
      clearTimeout(refreshTimer);
      clearInterval(fallback);
      socket?.close();
    }

    function connect() {
      if (disposed) return;
      socket = new WebSocket(url);
      socket.onopen = () => {
        retryDelay = 500;
        reconnectAttempts = 0;
      };
      socket.onmessage = (event?: MessageEvent) => {
        if (disposed) return;
        retryDelay = 500;
        reconnectAttempts = 0;

        if (typeof event?.data === "string" && event.data.startsWith("{")) {
          try {
            const payload = JSON.parse(event.data);
            if (payload?.type === "presence" && Array.isArray(payload.users)) {
              onPresenceRef.current?.(payload.users as PresenceUser[]);
              return;
            }
          } catch {
            // Fall through to standard refresh handling
          }
        }

        if (refreshTimer !== undefined) return;
        refreshTimer = setTimeout(() => {
          refreshTimer = undefined;
          onRefresh.current();
        }, 80);
      };
      socket.onclose = (event?: CloseEvent) => {
        if (disposed) return;
        if (event && AUTH_CLOSE_CODES.has(event.code)) {
          stop();
          return;
        }
        reconnectAttempts += 1;
        if (reconnectAttempts > MAX_RECONNECT_ATTEMPTS) {
          stop();
          return;
        }
        retryTimer = setTimeout(connect, retryDelay);
        retryDelay = Math.min(60_000, retryDelay * 2);
      };
    }

    retryTimer = setTimeout(connect, 0);
    const fallback = setInterval(() => {
      if (!disposed && socket?.readyState !== WebSocket.OPEN) onRefresh.current();
    }, 10_000);
    const unsubscribeUnauthorized = onUnauthorized(() => {
      stop();
    });
    return () => {
      unsubscribeUnauthorized();
      stop();
    };
  }, [path, user]);
}
