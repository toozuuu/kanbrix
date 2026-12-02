import { describe, expect, it } from "vitest";
import { matchesIssueQuery, parseIssueQuery, removeQueryToken } from "./queryFilter";
import type { Issue } from "../types";

const baseIssue: Issue = {
  id: "iss-1",
  project_id: "proj-1",
  project_key: "KBX",
  issue_number: 42,
  identifier: "KBX-42",
  title: "Fix authentication token refresh",
  description: "Refresh cookie fails on background tabs",
  type: "Bug",
  priority: "High",
  status_id: "st-2",
  status_name: "In Progress",
  status_category: "Active",
  assignee_id: "user-1",
  assignee_name: "Ada Lovelace",
  reporter_id: "user-2",
  reporter_name: "Grace Hopper",
  position: 1000,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T20:00:00Z",
  labels: [
    { id: "lbl-1", name: "backend", color: "#3b82f6" },
    { id: "lbl-2", name: "security", color: "#ef4444" },
  ],
};

describe("parseIssueQuery", () => {
  it("parses structured tokens and free text", () => {
    const parsed = parseIssueQuery('assignee:me priority:high type:bug status:!done label:backend updated:>24h auth token');
    expect(parsed.hasStructuredTokens).toBe(true);
    expect(parsed.freeText).toBe("auth token");
    expect(parsed.tokens).toEqual([
      { key: "assignee", value: "me", negated: false, raw: "assignee:me" },
      { key: "priority", value: "high", negated: false, raw: "priority:high" },
      { key: "type", value: "bug", negated: false, raw: "type:bug" },
      { key: "status", value: "done", negated: true, raw: "status:!done" },
      { key: "label", value: "backend", negated: false, raw: "label:backend" },
      { key: "updated", value: ">24h", negated: false, raw: "updated:>24h" },
    ]);
  });

  it("supports quoted values and dash negation", () => {
    const parsed = parseIssueQuery('-status:"In Progress" assignee:"Ada Lovelace"');
    expect(parsed.tokens).toEqual([
      { key: "status", value: "In Progress", negated: true, raw: '-status:"In Progress"' },
      { key: "assignee", value: "Ada Lovelace", negated: false, raw: 'assignee:"Ada Lovelace"' },
    ]);
    expect(parsed.freeText).toBe("");
  });

  it("preserves unknown key:value pairs as free text", () => {
    const parsed = parseIssueQuery("http://example.com foo:bar");
    expect(parsed.hasStructuredTokens).toBe(false);
    expect(parsed.freeText).toBe("http://example.com foo:bar");
  });

  it("removes a specific token cleanly", () => {
    const next = removeQueryToken("priority:high status:!done login", "status:!done");
    expect(next).toBe("priority:high login");
  });
});

describe("matchesIssueQuery", () => {
  const now = Date.parse("2026-12-01T22:00:00Z"); // 2 hours after baseIssue.updated_at

  it("matches combined structured tokens and free text", () => {
    const parsed = parseIssueQuery("assignee:me priority:high type:bug status:!done label:backend updated:>24h refresh");
    expect(matchesIssueQuery(baseIssue, parsed, { currentUserId: "user-1", now })).toBe(true);
  });

  it("fails when assignee:me does not match current user", () => {
    const parsed = parseIssueQuery("assignee:me");
    expect(matchesIssueQuery(baseIssue, parsed, { currentUserId: "user-999", now })).toBe(false);
  });

  it("supports assignee:unassigned", () => {
    const unassigned = { ...baseIssue, assignee_id: null, assignee_name: null };
    const parsed = parseIssueQuery("assignee:unassigned");
    expect(matchesIssueQuery(unassigned, parsed, { now })).toBe(true);
    expect(matchesIssueQuery(baseIssue, parsed, { now })).toBe(false);
  });

  it("evaluates negated status and priority tokens", () => {
    expect(matchesIssueQuery(baseIssue, parseIssueQuery("status:!done"), { now })).toBe(true);
    expect(matchesIssueQuery(baseIssue, parseIssueQuery('status:!"In Progress"'), { now })).toBe(false);
    expect(matchesIssueQuery(baseIssue, parseIssueQuery("priority:!low"), { now })).toBe(true);
    expect(matchesIssueQuery(baseIssue, parseIssueQuery("priority:!high"), { now })).toBe(false);
  });

  it("evaluates updated duration filters (> and <)", () => {
    expect(matchesIssueQuery(baseIssue, parseIssueQuery("updated:>3h"), { now })).toBe(true);
    expect(matchesIssueQuery(baseIssue, parseIssueQuery("updated:>1h"), { now })).toBe(false);
    expect(matchesIssueQuery(baseIssue, parseIssueQuery("updated:<1h"), { now })).toBe(true);
    expect(matchesIssueQuery(baseIssue, parseIssueQuery("updated:-3h"), { now })).toBe(true);
  });

  it("supports JQL-style OR clauses, comma lists, points comparisons, and resolution filters", () => {
    const withPoints = { ...baseIssue, story_points: 5, resolution: "Fixed" };
    expect(matchesIssueQuery(withPoints, parseIssueQuery("priority:low,high"), { now })).toBe(true);
    expect(matchesIssueQuery(withPoints, parseIssueQuery("priority:low,urgent"), { now })).toBe(false);
    expect(matchesIssueQuery(withPoints, parseIssueQuery("priority:low OR type:bug"), { now })).toBe(true);
    expect(matchesIssueQuery(withPoints, parseIssueQuery("priority:low OR type:epic"), { now })).toBe(false);
    expect(matchesIssueQuery(withPoints, parseIssueQuery("points:>=5"), { now })).toBe(true);
    expect(matchesIssueQuery(withPoints, parseIssueQuery("points:>5"), { now })).toBe(false);
    expect(matchesIssueQuery(withPoints, parseIssueQuery("resolution:fixed"), { now })).toBe(true);
    expect(matchesIssueQuery(baseIssue, parseIssueQuery("resolution:unresolved"), { now })).toBe(true);
    expect(matchesIssueQuery(baseIssue, parseIssueQuery("points:none"), { now })).toBe(true);
  });
});
