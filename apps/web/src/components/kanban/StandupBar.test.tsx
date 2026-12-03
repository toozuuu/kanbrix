import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { buildStandupParticipants, StandupBar } from "./StandupBar";
import type { Issue } from "../../types";

const baseIssue: Issue = {
  id: "1",
  project_id: "p1",
  project_key: "KAN",
  issue_number: 1,
  identifier: "KAN-1",
  title: "Ship feature",
  type: "Task",
  priority: "Medium",
  status_id: "s1",
  status_name: "In Progress",
  status_category: "Active",
  reporter_id: "u0",
  reporter_name: "Lead",
  labels: [],
  position: 1000,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

describe("StandupBar", () => {
  it("builds per-member standup counts and cycles participants", () => {
    const issues: Issue[] = [
      { ...baseIssue, id: "1", assignee_id: "u1", assignee_name: "Alice" },
      {
        ...baseIssue,
        id: "2",
        assignee_id: "u1",
        assignee_name: "Alice",
        due_date: "2020-01-01",
      },
      { ...baseIssue, id: "3", assignee_id: "u2", assignee_name: "Bob", status_category: "Todo" },
    ];
    const participants = buildStandupParticipants(issues);
    expect(participants[0]).toMatchObject({ name: "Alice", active: 2, overdue: 1 });

    const onSelect = vi.fn();
    render(
      <StandupBar
        participants={participants}
        activeId="u1"
        onSelect={onSelect}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/2 active/i)).toBeInTheDocument();
    expect(screen.getByText(/1 overdue/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /next team member/i }));
    expect(onSelect).toHaveBeenCalledWith("u2");
  });
});
