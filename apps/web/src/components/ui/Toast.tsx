import React, { createContext, useContext, useState, useCallback, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import * as m from "motion/react-m";
import { useMotionAllowed } from "../../lib/useMotionAllowed";
import { cn } from "../../lib/utils";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";

type ToastType = "success" | "error" | "info";

interface Toast {
  id: string;
  type: ToastType;
  message: string;
}

interface ToastContextType {
  toast: (message: string, type?: ToastType) => void;
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

function ToastViewport({ children }: { children: React.ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const viewport = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    function updateHost() {
      const dialogs = document.querySelectorAll<HTMLDialogElement>("dialog[open]");
      setHost(dialogs[dialogs.length - 1] ?? document.body);
    }

    updateHost();
    const observer = new MutationObserver(updateHost);
    observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ["open"] });
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element?.showPopover) return;
    // The top layer keeps the toast above a native dialog and outside its scrollable bounds.
    // Its host stays inside the active dialog so the dismiss button remains interactive.
    element.setAttribute("popover", "manual");
    element.showPopover();
  }, [host]);

  return host && createPortal(
    <div ref={viewport} className="pointer-events-none fixed inset-auto bottom-4 right-4 z-[100] m-0 flex max-h-none w-[calc(100%-2rem)] max-w-sm flex-col gap-2 overflow-visible border-0 bg-transparent p-0">
      {children}
    </div>,
    host,
  );
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const animated = useMotionAllowed();

  const toast = useCallback((message: string, type: ToastType = "info") => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts((prev) => [...prev, { id, type, message }]);

    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      {toasts.length > 0 && <ToastViewport>
        {toasts.map((t) => (
          <m.div
            key={t.id}
            role={t.type === "error" ? "alert" : "status"}
            initial={animated ? { opacity: 0, y: 6 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: animated ? 0.18 : 0, ease: "easeOut" }}
            className={cn(
              "pointer-events-auto flex items-center justify-between p-4 rounded-2xl border bg-card/95 backdrop-blur-md shadow-[var(--shadow-lg)]",
              t.type === "success" && "bg-card border-emerald-500/20 text-foreground",
              t.type === "error" && "bg-card border-destructive/30 text-foreground",
              t.type === "info" && "bg-card border-border text-foreground"
            )}
          >
            <div className="flex items-center gap-2.5">
              {t.type === "success" && <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />}
              {t.type === "error" && <AlertCircle className="h-4 w-4 text-destructive shrink-0" />}
              {t.type === "info" && <Info className="h-4 w-4 text-primary shrink-0" />}
              <span className="text-sm font-medium">{t.message}</span>
            </div>
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => removeToast(t.id)}
              className="p-1 rounded text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </m.div>
        ))}
      </ToastViewport>}
    </ToastContext.Provider>
  );
}

export const useToast = () => {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used within ToastProvider");
  return context;
};
