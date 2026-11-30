import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BoardSummary } from "./BoardSummary";
import type { Issue, IssueStatus } from "../../types";

vi.mock("../../context/useConfiguration", () => ({
  useConfiguration: () => ({ data: undefined }),
}));

const statuses: IssueStatus[] = [
  { id: "st-1", name: "To Do", category: "Todo", position: 0 },
  { id: "st-2", name: "Done", category: "Done", position: 1000 },
];

const nowIso = new Date().toISOString();

const issues: Issue[] = [
  {
    id: "iss-1",
    project_id: "proj-1",
    project_key: "KBX",
    issue_number: 1,
    identifier: "KBX-1",
    title: "Build summary view",
    type: "Story",
    priority: "High",
    status_id: "st-2",
    status_name: "Done",
    status_category: "Done",
    reporter_id: "u1",
    reporter_name: "Alice",
    assignee_id: "u1",
    assignee_name: "Alice",
    labels: [],
    position: 1000,
    created_at: nowIso,
    updated_at: nowIso,
  },
  {
    id: "iss-2",
    project_id: "proj-1",
    project_key: "KBX",
    issue_number: 2,
    identifier: "KBX-2",
    title: "Fix card alignment",
    type: "Bug",
    priority: "Medium",
    status_id: "st-1",
    status_name: "To Do",
    status_category: "Todo",
    reporter_id: "u1",
    reporter_name: "Alice",
    labels: [],
    position: 2000,
    created_at: nowIso,
    updated_at: nowIso,
  },
];

describe("BoardSummary", () => {
  it("renders KPIs, status overview, priority breakdown, types of work, and team workload", () => {
    const onIssueClick = vi.fn();
    render(<BoardSummary issues={issues} statuses={statuses} onIssueClick={onIssueClick} />);

    expect(screen.getByText("Status overview")).toBeInTheDocument();
    expect(screen.getByText("Priority breakdown")).toBeInTheDocument();
    expect(screen.getByText("Types of work")).toBeInTheDocument();
    expect(screen.getByText("Team workload")).toBeInTheDocument();
    expect(screen.getByText("Recent activity")).toBeInTheDocument();

    expect(screen.getByText("Total items")).toBeInTheDocument();
    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("Unassigned")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /KBX-1/i }));
    expect(onIssueClick).toHaveBeenCalledWith(issues[0]);
  });
});
