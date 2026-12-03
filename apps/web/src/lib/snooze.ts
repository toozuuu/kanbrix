const STORAGE_KEY = "kanbrix-snoozed-issues";

export type SnoozeMap = Record<string, number>;

export function tomorrowMorning(from = new Date()): number {
  const next = new Date(from);
  next.setDate(next.getDate() + 1);
  next.setHours(9, 0, 0, 0);
  return next.getTime();
}

export function loadSnoozes(now = Date.now()): SnoozeMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const active: SnoozeMap = {};
    for (const [id, until] of Object.entries(parsed)) {
      if (typeof until === "number" && until > now) {
        active[id] = until;
      }
    }
    return active;
  } catch {
    return {};
  }
}

export function saveSnoozes(map: SnoozeMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota/private-mode errors.
  }
}

export function isIssueSnoozed(map: SnoozeMap, issueId: string, now = Date.now()): boolean {
  const until = map[issueId];
  return typeof until === "number" && until > now;
}
