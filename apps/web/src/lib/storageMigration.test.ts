import { beforeEach, describe, expect, it } from "vitest";
import { readMigratedItem } from "./storageMigration";
import {
  activeProjectKey,
  activeWorkspaceKey,
  legacyActiveProjectKey,
  legacyActiveWorkspaceKey,
  legacyProjectSelectionKey,
  legacyWorkspaceSelectionKey,
  projectSelectionKey,
  workspaceSelectionKey,
} from "./workspaceSelection";

describe("storageMigration & workspaceSelection", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("reads existing current key without touching legacy key", () => {
    localStorage.setItem("kanbrix-theme", "dark");
    localStorage.setItem("rusttrack-theme", "light");
    expect(readMigratedItem("kanbrix-theme", "rusttrack-theme")).toBe("dark");
    expect(localStorage.getItem("rusttrack-theme")).toBe("light");
  });

  it("migrates legacy key to new key and removes legacy entry", () => {
    localStorage.setItem("rusttrack-theme", "dark");
    expect(readMigratedItem("kanbrix-theme", "rusttrack-theme")).toBe("dark");
    expect(localStorage.getItem("kanbrix-theme")).toBe("dark");
    expect(localStorage.getItem("rusttrack-theme")).toBeNull();
  });

  it("returns null when neither key exists", () => {
    expect(readMigratedItem("kanbrix-theme", "rusttrack-theme")).toBeNull();
  });

  it("builds per-user workspace and project storage keys", () => {
    expect(workspaceSelectionKey("u1")).toBe(`${activeWorkspaceKey}.u1`);
    expect(legacyWorkspaceSelectionKey("u1")).toBe(`${legacyActiveWorkspaceKey}.u1`);
    expect(projectSelectionKey("u1", "w1")).toBe(`${activeProjectKey}.u1.w1`);
    expect(legacyProjectSelectionKey("u1", "w1")).toBe(`${legacyActiveProjectKey}.u1.w1`);
  });
});
