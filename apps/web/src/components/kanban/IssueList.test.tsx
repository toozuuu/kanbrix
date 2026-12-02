import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { IssueList } from "./IssueList";
import type { Issue, IssueStatus } from "../../types";

const projectId = "22222222-2222-4222-8222-222222222222";
const statusTodo: IssueStatus = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Todo",
  category: "todo",
  position: 1,
};

function makeIssues(count: number): Issue[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `00000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
    project_id: projectId,
    project_key: "CORE",
    issue_number: idx + 1,
    identifier: `CORE-${idx + 1}`,
    title: `Issue item ${idx + 1}`,
    type: "Task",
    priority: "Medium",
    status_id: statusTodo.id,
    status_name: statusTodo.name,
    status_category: statusTodo.category,
    reporter_id: "33333333-3333-4333-8333-333333333333",
    reporter_name: "Ada",
    position: idx + 1,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    labels: [],
  }));
}

describe("IssueList", () => {
  it("renders all rows directly when below the virtualization threshold", () => {
    const issues = makeIssues(5);
    render(
      <IssueList
        issues={issues}
        statuses={[statusTodo]}
        movingIssueIds={new Set()}
        onIssueClick={vi.fn()}
      />,
    );

    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(document.querySelector('[data-virtualized="true"]')).toBeNull();
  });

  it("virtualizes large lists and updates the visible window on scroll", () => {
    const issues = makeIssues(120);
    render(
      <IssueList
        issues={issues}
        statuses={[statusTodo]}
        movingIssueIds={new Set()}
        onIssueClick={vi.fn()}
      />,
    );

    const scroller = document.querySelector('[data-virtualized="true"]') as HTMLDivElement;
    expect(scroller).not.toBeNull();
    expect(screen.getAllByRole("listitem").length).toBeLessThan(40);
    expect(screen.getByText("Issue item 1")).toBeInTheDocument();
    expect(screen.queryByText("Issue item 100")).not.toBeInTheDocument();

    scroller.scrollTop = 68 * 95;
    fireEvent.scroll(scroller);

    expect(screen.getByText("Issue item 100")).toBeInTheDocument();
    expect(screen.queryByText("Issue item 1")).not.toBeInTheDocument();
  });
});
