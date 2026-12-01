import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { KanbanBoard } from "./KanbanBoard";
import type { Issue, IssueStatus } from "../../types";

vi.mock("../ui/Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock("../../context/useConfiguration", () => ({
  useConfiguration: () => ({ data: undefined }),
}));

const statuses: IssueStatus[] = [
  { id: "st-1", name: "Backlog", category: "Backlog", position: 0 },
  { id: "st-2", name: "To Do", category: "Todo", position: 1000 },
];

const issues: Issue[] = [
  {
    id: "iss-1",
    project_id: "proj-1",
    project_key: "RVLB",
    issue_number: 1,
    identifier: "RVLB-1",
    title: "Lot Detail",
    type: "Task",
    priority: "Medium",
    status_id: "st-1",
    status_name: "Backlog",
    status_category: "Backlog",
    reporter_id: "user-1",
    reporter_name: "Owner",
    labels: [],
    position: 1000,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
  },
];

describe("KanbanBoard drag-to-scroll", () => {
  it("pans horizontally when dragging on empty board space", () => {
    const { container } = render(
      <KanbanBoard
        statuses={statuses}
        issues={issues}
        nextPositions={new Map()}
        onIssueClick={vi.fn()}
        onIssueCreated={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    const scroller = container.querySelector("[data-board-scroll]") as HTMLDivElement;
    Object.defineProperty(scroller, "scrollWidth", { configurable: true, value: 1200 });
    Object.defineProperty(scroller, "clientWidth", { configurable: true, value: 600 });
    scroller.scrollLeft = 100;

    const downEvent = Object.assign(
      new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 400 }),
      { pointerType: "mouse" },
    );
    act(() => {
      scroller.dispatchEvent(downEvent);
      window.dispatchEvent(new MouseEvent("pointermove", { clientX: 300 }));
    });
    expect(scroller.scrollLeft).toBe(200);

    act(() => {
      window.dispatchEvent(new MouseEvent("pointerup"));
    });
  });

  it("does not pan when dragging from an issue card", () => {
    const { container } = render(
      <KanbanBoard
        statuses={statuses}
        issues={issues}
        nextPositions={new Map()}
        onIssueClick={vi.fn()}
        onIssueCreated={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    const scroller = container.querySelector("[data-board-scroll]") as HTMLDivElement;
    Object.defineProperty(scroller, "scrollWidth", { configurable: true, value: 1200 });
    Object.defineProperty(scroller, "clientWidth", { configurable: true, value: 600 });
    scroller.scrollLeft = 100;

    const card = screen.getByText("Lot Detail").closest("[data-issue-card]")!;
    const downEvent = Object.assign(
      new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 400 }),
      { pointerType: "mouse" },
    );
    act(() => {
      card.dispatchEvent(downEvent);
      window.dispatchEvent(new MouseEvent("pointermove", { clientX: 300 }));
    });
    expect(scroller.scrollLeft).toBe(100);

    act(() => {
      window.dispatchEvent(new MouseEvent("pointerup"));
    });
  });
});
