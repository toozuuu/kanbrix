import { useState, useSyncExternalStore } from "react";
import type { BoardDensity } from "./IssueCard";

function subscribeToViewport(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

export function useKanbanPreferences() {
  const narrowScreen = useSyncExternalStore(subscribeToViewport, () => window.innerWidth < 768);

  const [density, setDensity] = useState<BoardDensity>(() => {
    try {
      return localStorage.getItem("kanbrix-board-density") === "compact"
        ? "compact"
        : "comfortable";
    } catch {
      return "comfortable";
    }
  });

  const toggleDensity = () => {
    setDensity((prev) => {
      const next: BoardDensity = prev === "compact" ? "comfortable" : "compact";
      try {
        localStorage.setItem("kanbrix-board-density", next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const [promptOnDone, setPromptOnDone] = useState<boolean>(() => {
    try {
      return localStorage.getItem("kanbrix-prompt-on-done") === "true";
    } catch {
      return false;
    }
  });

  const togglePromptOnDone = () => {
    setPromptOnDone((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("kanbrix-prompt-on-done", String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  return {
    narrowScreen,
    density,
    toggleDensity,
    promptOnDone,
    togglePromptOnDone,
  };
}
