import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TransitionPromptModal } from "./TransitionPromptModal";
import type { Issue } from "../../types";

const issue: Issue = {
  id: "11111111-1111-4111-8111-111111111111",
  project_id: "22222222-2222-4222-8222-222222222222",
  project_key: "CORE",
  issue_number: 5,
  identifier: "CORE-5",
  title: "Ship transition screen",
  type: "Task",
  priority: "Medium",
  status_id: "s1",
  status_name: "In Review",
  status_category: "in_review",
  reporter_id: "u1",
  reporter_name: "Ada",
  position: 1,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
  labels: [],
};

describe("TransitionPromptModal", () => {
  it("submits selected resolution and trimmed closing comment", () => {
    const onConfirm = vi.fn();

    render(
      <TransitionPromptModal
        isOpen={true}
        issue={issue}
        targetStatusName="Done"
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.change(screen.getByLabelText("Resolution"), { target: { value: "Fixed" } });
    fireEvent.change(screen.getByLabelText("Closing comment (optional)"), {
      target: { value: "  Verified in staging  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Move to Done" }));

    expect(onConfirm).toHaveBeenCalledWith({
      resolution: "Fixed",
      comment: "Verified in staging",
    });
  });
});
