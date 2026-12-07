import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AssigneePicker, issueAssigneeIds, issueAssignees } from "./AssigneePicker";
import type { WorkspaceMember } from "../../types";

const members: WorkspaceMember[] = [
  {
    user_id: "u1",
    name: "Alice",
    email: "alice@example.com",
    role: "Owner",
    joined_at: "2026-01-01T00:00:00Z",
  },
  {
    user_id: "u2",
    name: "Bob",
    email: "bob@example.com",
    role: "Member",
    joined_at: "2026-01-01T00:00:00Z",
  },
];

describe("AssigneePicker", () => {
  it("filters and toggles multiple assignees via the autocomplete selectbox", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <AssigneePicker
        members={members}
        selectedIds={["u1"]}
        onChange={onChange}
        currentUserId="u2"
      />,
    );

    expect(screen.getByText("Alice")).toBeInTheDocument();

    const input = screen.getByRole("combobox", { name: "Assignees" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "bob" } });

    const bobOption = screen.getByRole("button", { name: /Bob/i });
    fireEvent.mouseDown(bobOption);
    expect(onChange).toHaveBeenCalledWith(["u1", "u2"]);

    rerender(
      <AssigneePicker
        members={members}
        selectedIds={["u1", "u2"]}
        onChange={onChange}
        currentUserId="u2"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove assignee Alice" }));
    expect(onChange).toHaveBeenCalledWith(["u2"]);
  });

  it("supports keyboard selection with Enter and removing last chip with Backspace", () => {
    const onChange = vi.fn();
    render(
      <AssigneePicker
        members={members}
        selectedIds={["u1"]}
        onChange={onChange}
        currentUserId="u2"
      />,
    );

    const input = screen.getByRole("combobox", { name: "Assignees" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "bob@example.com" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(["u1", "u2"]);

    fireEvent.keyDown(input, { key: "Backspace" });
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it("falls back to legacy single assignee fields when assignees array is absent", () => {
    expect(
      issueAssignees({ assignee_id: "u1", assignee_name: "Alice", assignee_avatar_url: null }),
    ).toEqual([{ user_id: "u1", name: "Alice", avatar_url: null }]);
    expect(issueAssigneeIds({ assignee_id: "u1" })).toEqual(["u1"]);
  });
});
