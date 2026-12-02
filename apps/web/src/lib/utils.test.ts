import { describe, expect, it } from "vitest";
import {
  cn,
  extractWorkspaceSlugCode,
  formatDate,
  formatRelativeTime,
  getInitials,
  getPriorityColor,
  getTypeBadge,
  workspaceSlugBase,
  workspaceSlugCode,
  workspaceSlugFromName,
} from "./utils";

describe("utils", () => {
  it("merges Tailwind classes with cn", () => {
    expect(cn("px-2 py-1", "px-4", false && "hidden")).toBe("py-1 px-4");
  });

  it("formats dates and falls back gracefully on invalid input", () => {
    expect(formatDate("2026-12-03T00:00:00Z")).toBe("Dec 3, 2026");
    expect(formatDate("not-a-date")).toBe("not-a-date");
    expect(formatRelativeTime("2020-01-01T00:00:00Z")).toContain("ago");
    expect(formatRelativeTime("bad")).toBe("bad");
  });

  it("computes initials cleanly", () => {
    expect(getInitials("")).toBe("??");
    expect(getInitials("Ada")).toBe("A");
    expect(getInitials("Ada Lovelace")).toBe("AL");
    expect(getInitials("Grace Brewster Murray Hopper")).toBe("GB");
  });

  it("builds and parses workspace slugs", () => {
    expect(workspaceSlugBase("  Acme Corp & Labs!  ")).toBe("acme-corp-labs");
    expect(workspaceSlugBase("a".repeat(60), 10)).toBe("aaaaaaaaaa");

    const code = workspaceSlugCode(6);
    expect(code).toMatch(/^[a-z0-9]{6}$/);

    expect(extractWorkspaceSlugCode("acme-ab12cd")).toBe("ab12cd");
    expect(extractWorkspaceSlugCode("acme-short")).toBeNull();

    expect(workspaceSlugFromName("Acme Corp", "ab12cd")).toBe("acme-corp-ab12cd");
    expect(workspaceSlugFromName("Acme Corp", "x")).toBe("acme-corp");
    expect(workspaceSlugFromName("!!!", "ab12cd")).toBe("ab12cd");
  });

  it("returns priority colors and type badges for all variants", () => {
    expect(getPriorityColor("Urgent")).toContain("red");
    expect(getPriorityColor("High")).toContain("amber");
    expect(getPriorityColor("Medium")).toContain("blue");
    expect(getPriorityColor("Low")).toContain("slate");
    expect(getPriorityColor("Lowest")).toContain("slate");
    expect(getPriorityColor("Custom")).toContain("muted");

    expect(getTypeBadge("Bug").label).toBe("Bug");
    expect(getTypeBadge("Defect").label).toBe("Defect");
    expect(getTypeBadge("Story").label).toBe("Story");
    expect(getTypeBadge("Epic").label).toBe("Epic");
    expect(getTypeBadge("subtask").label).toBe("Sub-task");
    expect(getTypeBadge("Sub-task").label).toBe("Sub-task");
    expect(getTypeBadge("Task").label).toBe("Task");
    expect(getTypeBadge("Spike").label).toBe("Spike");
  });
});
