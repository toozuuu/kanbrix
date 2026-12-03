import { beforeEach, describe, expect, it } from "vitest";
import { isIssueSnoozed, loadSnoozes, saveSnoozes, tomorrowMorning } from "./snooze";

describe("snooze utilities", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("persists active snoozes and prunes expired ones on load", () => {
    const now = Date.now();
    saveSnoozes({
      "active-1": now + 60_000,
      "expired-1": now - 1_000,
    });

    const loaded = loadSnoozes(now);
    expect(isIssueSnoozed(loaded, "active-1", now)).toBe(true);
    expect(isIssueSnoozed(loaded, "expired-1", now)).toBe(false);
  });

  it("computes tomorrow morning at 09:00 local time", () => {
    const base = new Date(2026, 4, 10, 15, 30, 0, 0);
    const wake = new Date(tomorrowMorning(base));
    expect(wake.getFullYear()).toBe(2026);
    expect(wake.getMonth()).toBe(4);
    expect(wake.getDate()).toBe(11);
    expect(wake.getHours()).toBe(9);
    expect(wake.getMinutes()).toBe(0);
  });
});
