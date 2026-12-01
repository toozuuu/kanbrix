import { useEffect, useRef } from "react";

export function useLiveRefresh(path: string | undefined, user: string | undefined, refresh: () => void) {
  const onRefresh = useRef(refresh);
  useEffect(() => { onRefresh.current = refresh; }, [refresh]);

  useEffect(() => {
    if (!path || !user) return;
    const url = new URL(path, location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    let disposed = false;
    let retryDelay = 500;
    let socket: WebSocket | undefined;
    let retryTimer: ReturnType<typeof setTimeout>;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;

    function connect() {
      socket = new WebSocket(url);
      socket.onmessage = () => {
        if (disposed || refreshTimer !== undefined) return;
        retryDelay = 500;
        refreshTimer = setTimeout(() => {
          refreshTimer = undefined;
          onRefresh.current();
        }, 80);
      };
      socket.onclose = () => {
        if (disposed) return;
        retryTimer = setTimeout(connect, retryDelay);
        retryDelay = Math.min(60_000, retryDelay * 2);
      };
    }

    retryTimer = setTimeout(connect, 0);
    const fallback = setInterval(() => {
      if (socket?.readyState !== WebSocket.OPEN) onRefresh.current();
    }, 10_000);
    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      clearTimeout(refreshTimer);
      clearInterval(fallback);
      socket?.close();
    };
  }, [path, user]);
}
