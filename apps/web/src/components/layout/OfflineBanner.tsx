import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Wifi, WifiOff } from "lucide-react";

export function OfflineBanner() {
  const queryClient = useQueryClient();
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [justReconnected, setJustReconnected] = useState(false);
  const wasOfflineRef = useRef(false);

  useEffect(() => {
    let timer: number | undefined;

    const handleOffline = () => {
      wasOfflineRef.current = true;
      setOnline(false);
      setJustReconnected(false);
      if (timer) window.clearTimeout(timer);
    };

    const handleOnline = () => {
      setOnline(true);
      if (wasOfflineRef.current) {
        wasOfflineRef.current = false;
        setJustReconnected(true);
        void queryClient.invalidateQueries();
        timer = window.setTimeout(() => setJustReconnected(false), 3000);
      }
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      if (timer) window.clearTimeout(timer);
    };
  }, [queryClient]);

  if (online && !justReconnected) return null;

  return (
    <div
      data-offline-banner=""
      role="status"
      aria-live="polite"
      className={
        online
          ? "flex shrink-0 items-center justify-center gap-2 border-b border-success/30 bg-success/10 px-4 py-1.5 text-xs font-medium text-success"
          : "flex shrink-0 items-center justify-center gap-2 border-b border-warning/30 bg-warning/15 px-4 py-1.5 text-xs font-medium text-warning"
      }
    >
      {online ? (
        <>
          <Wifi className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Back online — refreshing workspace…</span>
        </>
      ) : (
        <>
          <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>You’re offline. Viewing cached data until your connection returns.</span>
        </>
      )}
    </div>
  );
}
