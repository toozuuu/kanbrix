import { describe, expect, it } from "vitest";
import { formatIssueForAgent } from "./agentContext";
import type { Comment, Issue } from "../types";

const baseIssue: Issue = {
  id: "11111111-1111-4111-8111-111111111111",
  project_id: "22222222-2222-4222-8222-222222222222",
  project_key: "CORE",
  issue_number: 42,
  identifier: "CORE-42",
  title: "Fix webhook retry backoff",
  description: "Add exponential backoff for failed webhook deliveries.",
  type: "Bug",
  priority: "High",
  status_id: "33333333-3333-4333-8333-333333333333",
  status_name: "In Progress",
  status_category: "in_progress",
  reporter_id: "44444444-4444-4444-8444-444444444444",
  reporter_name: "Ada",
  story_points: 5,
  due_date: "2026-12-10T00:00:00Z",
  position: 1,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-02T10:00:00Z",
  labels: [{ id: "l1", name: "backend", color: "#3b82f6" }],
};

describe("formatIssueForAgent", () => {
  it("formats metadata, description, and recent comments as Markdown", () => {
    const comments: Comment[] = [
      {
        id: "c1",
        issue_id: baseIssue.id,
        author_id: "u1",
        author_name: "Grace",
        body: "Make sure we cap retries at 5 attempts.",
        created_at: "2026-12-02T12:00:00Z",
        updated_at: "2026-12-02T12:00:00Z",
      },
    ];

    const out = formatIssueForAgent({
      issue: baseIssue,
      statusName: "In Progress",
      sprintName: "Sprint 14",
      assigneeName: "Linus",
      issueUrl: "https://kanbrix.example/issues/11111111-1111-4111-8111-111111111111",
      comments,
    });

    expect(out).toContain("# CORE-42: Fix webhook retry backoff");
    expect(out).toContain("- **Status**: In Progress");
    expect(out).toContain("- **Sprint**: Sprint 14");
    expect(out).toContain("- **Assignee**: Linus");
    expect(out).toContain("- **Labels**: backend");
    expect(out).toContain("## Description");
    expect(out).toContain("Add exponential backoff for failed webhook deliveries.");
    expect(out).toContain("## Recent Comments");
    expect(out).toContain("### Grace (2026-12-02)");
    expect(out).toContain("Make sure we cap retries at 5 attempts.");
  });

  it("handles empty description and no comments cleanly", () => {
    const out = formatIssueForAgent({
      issue: { ...baseIssue, description: "", labels: [] },
      statusName: "Todo",
    });

    expect(out).toContain("_No description provided._");
    expect(out).not.toContain("## Recent Comments");
  });
});
