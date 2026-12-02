import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MoveIssueModal } from "./MoveIssueModal";

describe("MoveIssueModal", () => {
  it("disables submit until both project and status are chosen, then submits", () => {
    const onProject = vi.fn();
    const onStatus = vi.fn();
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());

    const { rerender } = render(
      <MoveIssueModal
        isOpen={true}
        issueIdentifier="CORE-12"
        moveBusy={false}
        projectsPending={false}
        projectsSuccess={true}
        otherProjects={[{ id: "p2", workspace_id: "w1", name: "Platform", project_key: "PLAT", issue_counter: 0, created_at: "", updated_at: "" }]}
        targetProjectId=""
        onTargetProjectChange={onProject}
        statusesPending={false}
        targetStatuses={[{ id: "s1", name: "Todo", category: "Todo", position: 1 }]}
        targetStatusId=""
        onTargetStatusChange={onStatus}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByRole("button", { name: "Move issue" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Target project"), { target: { value: "p2" } });
    expect(onProject).toHaveBeenCalledWith("p2");

    rerender(
      <MoveIssueModal
        isOpen={true}
        issueIdentifier="CORE-12"
        moveBusy={false}
        projectsPending={false}
        projectsSuccess={true}
        otherProjects={[{ id: "p2", workspace_id: "w1", name: "Platform", project_key: "PLAT", issue_counter: 0, created_at: "", updated_at: "" }]}
        targetProjectId="p2"
        onTargetProjectChange={onProject}
        statusesPending={false}
        targetStatuses={[{ id: "s1", name: "Todo", category: "Todo", position: 1 }]}
        targetStatusId="s1"
        onTargetStatusChange={onStatus}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );

    const submitBtn = screen.getByRole("button", { name: "Move issue" });
    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);
    expect(onSubmit).toHaveBeenCalled();
  });
});
