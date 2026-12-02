import { describe, expect, it } from "vitest";
import { projectDocPath } from "./docLinks";
import { isSafeReturnPath, isUuid, issueIdFromLink, issuePath, issueReturnPath } from "./issueLinks";

const validId = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
const lowerId = validId.toLowerCase();

describe("issueLinks & docLinks", () => {
  it("validates UUIDs", () => {
    expect(isUuid(validId)).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isUuid(null)).toBe(false);
  });

  it("builds issue and doc paths", () => {
    expect(issuePath(lowerId)).toBe(`/issues/${lowerId}`);
    expect(issuePath(lowerId, "c1")).toBe(`/issues/${lowerId}?comment=c1`);
    expect(projectDocPath("p1", "d1")).toBe("/docs?project=p1&doc=d1");
  });

  it("extracts issue IDs from direct and legacy kanban links", () => {
    expect(issueIdFromLink(`/issues/${validId}`, "")).toBe(lowerId);
    expect(issueIdFromLink(`/issues/${validId}/`, "")).toBe(lowerId);
    expect(issueIdFromLink("/kanban", `?issue=${validId}`)).toBe(lowerId);
    expect(issueIdFromLink("/kanban", "?issue=bad")).toBeNull();
    expect(issueIdFromLink("/projects", `?issue=${validId}`)).toBeNull();
  });

  it("rejects open redirects in return paths", () => {
    expect(isSafeReturnPath("/kanban?view=board")).toBe(true);
    expect(isSafeReturnPath("//evil.example")).toBe(false);
    expect(isSafeReturnPath("https://evil.example")).toBe(false);
    expect(isSafeReturnPath(undefined)).toBe(false);
  });

  it("resolves issueReturnPath from search, state.returnTo, state.issueId, or fallback", () => {
    expect(issueReturnPath(null, "?return_to=%2Fbacklog")).toBe("/backlog");
    expect(issueReturnPath(null, "?return_to=//evil.example")).toBe("/dashboard");
    expect(issueReturnPath({ returnTo: "/my-work" })).toBe("/my-work");
    expect(issueReturnPath({ issueId: lowerId })).toBe(`/issues/${lowerId}`);
    expect(issueReturnPath({})).toBe("/dashboard");
  });
});
