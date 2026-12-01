import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TimelineView, computeIssueSpan, computeTimelineWindow } from "./TimelineView";
import type { Issue, Release, Sprint } from "../../types";

const baseIssue: Issue = {
  id: "iss-1",
  project_id: "proj-1",
  project_key: "KBX",
  issue_number: 1,
  identifier: "KBX-1",
  title: "Ship timeline view",
  type: "Story",
  priority: "High",
  status_id: "st-1",
  status_name: "In Progress",
  status_category: "Active",
  reporter_id: "u-1",
  reporter_name: "Ada",
  position: 0,
  start_date: "2026-11-01T00:00:00Z",
  due_date: "2026-11-10T00:00:00Z",
  created_at: "2026-10-28T00:00:00Z",
  updated_at: "2026-11-01T00:00:00Z",
  labels: [],
};

describe("TimelineView", () => {
  it("computes explicit and fallback issue spans", () => {
    const explicit = computeIssueSpan(baseIssue);
    expect(explicit.hasExplicitRange).toBe(true);
    expect(explicit.endMs).toBeGreaterThan(explicit.startMs);

    const fallback = computeIssueSpan({ ...baseIssue, start_date: null, due_date: null });
    expect(fallback.hasExplicitRange).toBe(false);
    expect(fallback.endMs).toBeGreaterThan(fallback.startMs);
  });

  it("enforces minimum 21-day window", () => {
    const start = Date.parse("2026-11-01T00:00:00Z");
    const win = computeTimelineWindow([{ startMs: start, endMs: start + 2 * 86400000 }], start);
    expect(win.totalDays).toBeGreaterThanOrEqual(21);
  });

  it("renders sprints, releases, and clickable issues", () => {
    const onIssueClick = vi.fn();
    const sprints: Sprint[] = [
      {
        id: "sp-1",
        project_id: "proj-1",
        name: "Sprint 12",
        status: "active",
        start_date: "2026-11-01T00:00:00Z",
        end_date: "2026-11-14T00:00:00Z",
        created_at: "2026-10-25T00:00:00Z",
      },
    ];
    const releases: Release[] = [
      {
        id: "rel-1",
        project_id: "proj-1",
        name: "v2.0.0",
        status: "unreleased",
        release_date: "2026-11-20T00:00:00Z",
        total_issues: 3,
        completed_issues: 1,
        created_at: "2026-10-25T00:00:00Z",
        updated_at: "2026-10-25T00:00:00Z",
      },
    ];

    render(
      <TimelineView
        issues={[baseIssue]}
        sprints={sprints}
        releases={releases}
        onIssueClick={onIssueClick}
      />,
    );

    expect(screen.getByText("Roadmap Timeline")).toBeInTheDocument();
    expect(screen.getAllByText("Sprint 12").length).toBeGreaterThan(0);
    expect(screen.getAllByText("v2.0.0").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /KBX-1.*Ship timeline view/i }));
    expect(onIssueClick).toHaveBeenCalledWith(baseIssue);
  });
});
