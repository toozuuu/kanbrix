import { useSyncExternalStore } from "react";

const motionPreference = "(prefers-reduced-motion: no-preference)";

function subscribe(onChange: () => void) {
  const preference = window.matchMedia?.(motionPreference);
  preference?.addEventListener?.("change", onChange);
  return () => preference?.removeEventListener?.("change", onChange);
}

function getSnapshot() {
  return window.matchMedia?.(motionPreference).matches ?? false;
}

export function useMotionAllowed() {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
