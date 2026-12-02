import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CalendarView } from "./CalendarView";
import type { Issue } from "../../types";

function makeIssue(overrides: Partial<Issue>): Issue {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    project_id: "22222222-2222-4222-8222-222222222222",
    project_key: "CORE",
    issue_number: 1,
    identifier: "CORE-1",
    title: "Release v1.1",
    type: "Task",
    priority: "High",
    status_id: "33333333-3333-4333-8333-333333333333",
    status_name: "Todo",
    status_category: "todo",
    reporter_id: "44444444-4444-4444-8444-444444444444",
    reporter_name: "Ada",
    position: 1,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    labels: [],
    ...overrides,
  };
}

describe("CalendarView", () => {
  it("renders scheduled issues on their due date and unscheduled issues separately", () => {
    const onIssueClick = vi.fn();
    const scheduled = makeIssue({
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      identifier: "CORE-10",
      title: "Ship calendar view",
      due_date: "2026-12-15T00:00:00Z",
    });
    const unscheduled = makeIssue({
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      identifier: "CORE-11",
      title: "Backlog cleanup",
      due_date: undefined,
    });

    render(
      <CalendarView
        issues={[scheduled, unscheduled]}
        onIssueClick={onIssueClick}
        initialDate={new Date("2026-12-01T12:00:00Z")}
      />,
    );

    expect(screen.getByText("December 2026")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Ship calendar view"));
    expect(onIssueClick).toHaveBeenCalledWith(scheduled);

    expect(screen.getByText("No due date (1)")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Backlog cleanup"));
    expect(onIssueClick).toHaveBeenCalledWith(unscheduled);
  });

  it("navigates between months", () => {
    render(
      <CalendarView
        issues={[]}
        onIssueClick={vi.fn()}
        initialDate={new Date("2026-12-01T12:00:00Z")}
      />,
    );

    expect(screen.getByText("December 2026")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByText("January 2027")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(screen.getByText("December 2026")).toBeInTheDocument();
  });
});
