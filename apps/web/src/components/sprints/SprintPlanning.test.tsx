import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SprintPlanning } from "./SprintPlanning";
import type { Issue, Sprint } from "../../types";

let workspaceRole: "Owner" | "Admin" | "Member" | "Viewer" = "Member";
let restrictions: Record<string, string[]> = {};

vi.mock("../../context/WorkspaceContext", () => ({
  useWorkspace: () => ({
    currentWorkspace: { id: "ws-1", name: "Workspace", role: workspaceRole },
  }),
}));

vi.mock("../../context/useConfiguration", () => ({
  useConfiguration: () => ({
    data: { configuration: { restrictions } },
  }),
}));

vi.mock("../ui/Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const sprints: Sprint[] = [
  {
    id: "sp-1",
    project_id: "proj-1",
    name: "Sprint 1",
    status: "active",
    created_at: "2026-01-01",
  },
  {
    id: "sp-2",
    project_id: "proj-1",
    name: "Sprint 2",
    status: "planned",
    created_at: "2026-01-01",
  },
];

const backlogIssues: Issue[] = [
  {
    id: "iss-1",
    project_id: "proj-1",
    project_key: "KBX",
    issue_number: 1,
    identifier: "KBX-1",
    title: "Backlog item",
    type: "Task",
    priority: "Medium",
    status_id: "st-1",
    status_name: "Todo",
    status_category: "Todo",
    reporter_id: "user-1",
    reporter_name: "Owner",
    labels: [],
    position: 1000,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
  },
];

describe("SprintPlanning permission disabling", () => {
  it("disables sprint and issue controls when member lacks permissions", () => {
    workspaceRole = "Member";
    restrictions = { Member: ["manage_sprints", "edit_issues"] };

    render(
      <SprintPlanning
        sprints={sprints}
        issues={backlogIssues}
        onIssueClick={vi.fn()}
        onRefresh={vi.fn()}
        onOpenNewSprint={vi.fn()}
        onOpenNewIssue={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "New Sprint" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "New Issue" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Complete Sprint" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Start Sprint" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Move Backlog item to sprint" })).toBeDisabled();
  });

  it("enables sprint and issue controls for Owner even if restrictions exist", () => {
    workspaceRole = "Owner";
    restrictions = { Member: ["manage_sprints", "edit_issues"] };

    render(
      <SprintPlanning
        sprints={sprints}
        issues={backlogIssues}
        onIssueClick={vi.fn()}
        onRefresh={vi.fn()}
        onOpenNewSprint={vi.fn()}
        onOpenNewIssue={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "New Sprint" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "New Issue" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Complete Sprint" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Start Sprint" })).toBeEnabled();
    expect(screen.getByRole("combobox", { name: "Move Backlog item to sprint" })).toBeEnabled();
  });
});
