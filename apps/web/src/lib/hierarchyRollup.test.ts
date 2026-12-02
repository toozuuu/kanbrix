import { describe, expect, it } from "vitest";
import { computeHierarchyRollups } from "./hierarchyRollup";
import type { Issue } from "../types";

function makeIssue(overrides: Partial<Issue>): Issue {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    project_id: "22222222-2222-4222-8222-222222222222",
    project_key: "CORE",
    issue_number: 1,
    identifier: "CORE-1",
    title: "Epic",
    type: "Epic",
    priority: "Medium",
    status_id: "s1",
    status_name: "In Progress",
    status_category: "in_progress",
    reporter_id: "u1",
    reporter_name: "Ada",
    position: 1,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    labels: [],
    ...overrides,
  };
}

describe("computeHierarchyRollups", () => {
  it("rolls up child completion counts and story points per parent issue", () => {
    const epic = makeIssue({ id: "e1", identifier: "CORE-1", title: "Auth Epic", type: "Epic" });
    const c1 = makeIssue({
      id: "c1",
      identifier: "CORE-2",
      parent_issue_id: "e1",
      type: "Task",
      status_name: "Done",
      status_category: "done",
      story_points: 5,
    });
    const c2 = makeIssue({
      id: "c2",
      identifier: "CORE-3",
      parent_issue_id: "e1",
      type: "Task",
      status_name: "Todo",
      status_category: "todo",
      story_points: 3,
    });
    const standalone = makeIssue({ id: "s1", identifier: "CORE-4", type: "Task" });

    const rollups = computeHierarchyRollups([epic, c1, c2, standalone]);
    expect(rollups).toHaveLength(1);
    expect(rollups[0]).toMatchObject({
      totalChildren: 2,
      doneChildren: 1,
      percentDone: 50,
      totalPoints: 8,
      donePoints: 5,
    });
  });
});
