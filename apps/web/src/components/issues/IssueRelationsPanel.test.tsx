import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IssueRelationsPanel } from "./IssueRelationsPanel";
import { api } from "../../lib/api";
import type { Issue } from "../../types";

vi.mock("../ui/Toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const date = "2026-12-01T00:00:00Z";
const issue: Issue = {
  id: "issue-1", project_id: "project-1", project_key: "KBX", issue_number: 1, identifier: "KBX-1",
  title: "Parent ticket", type: "Task", priority: "Medium",
  status_id: "status-1", status_name: "Open", status_category: "todo",
  reporter_id: "author", reporter_name: "Author", position: 0,
  created_at: date, updated_at: date, labels: [],
};

describe("IssueRelationsPanel", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(api.issues, "relations").mockResolvedValue({
      subtasks: [
        { id: "sub-1", identifier: "KBX-2", title: "Child task", priority: "Medium", status_name: "Open", status_category: "todo" },
      ],
      links: [
        { id: "link-1", link_type: "relates_to", issue_id: "issue-3", identifier: "KBX-3", title: "Related ticket", status_name: "Open" },
      ],
    });
  });

  it("allows members to remove added subtasks and linked issues", async () => {
    const removeSubtask = vi.spyOn(api.issues, "removeSubtask").mockResolvedValue(undefined);
    const removeLink = vi.spyOn(api.issues, "removeLink").mockResolvedValue(undefined);
    const onChanged = vi.fn();

    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <IssueRelationsPanel issue={issue} statuses={[]} config={undefined} onChanged={onChanged} readOnly={false} />
        </QueryClientProvider>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Remove subtask KBX-2" }));
    await waitFor(() => expect(removeSubtask).toHaveBeenCalledWith("issue-1", "sub-1"));

    fireEvent.click(screen.getByRole("button", { name: "Remove link to KBX-3" }));
    await waitFor(() => expect(removeLink).toHaveBeenCalledWith("issue-1", "link-1"));
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  it("hides remove controls when readOnly is true", async () => {
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <IssueRelationsPanel issue={issue} statuses={[]} config={undefined} onChanged={vi.fn()} readOnly />
        </QueryClientProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Child task")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove subtask KBX-2" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove link to KBX-3" })).not.toBeInTheDocument();
  });

  it("suggests existing project tickets when typing in the Link issue input", async () => {
    vi.spyOn(api.issues, "list").mockResolvedValue([
      issue,
      {
        ...issue,
        id: "issue-3",
        issue_number: 3,
        identifier: "KBX-3",
        title: "Related ticket",
      },
      {
        ...issue,
        id: "issue-9",
        issue_number: 9,
        identifier: "KBX-9",
        title: "Login OAuth callback timeout",
        status_name: "In Progress",
      },
    ]);
    const addLink = vi.spyOn(api.issues, "addLink").mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <IssueRelationsPanel issue={issue} statuses={[]} config={undefined} onChanged={vi.fn()} readOnly={false} />
        </QueryClientProvider>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Link issue/i }));
    const input = screen.getByRole("combobox", { name: "Target issue key" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "oauth" } });

    const option = await screen.findByRole("button", { name: /KBX-9.*Login OAuth callback timeout/i });
    fireEvent.mouseDown(option);

    expect(input).toHaveValue("KBX-9");
    fireEvent.click(screen.getByRole("button", { name: "Link" }));

    await waitFor(() => {
      expect(addLink).toHaveBeenCalledWith("issue-1", {
        target_identifier: "KBX-9",
        link_type: "relates_to",
      });
    });
  });
});
