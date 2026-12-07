import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { IssueDetailModal } from "./IssueDetailModal";
import { api } from "../../lib/api";
import type { Issue, WorkspaceMember } from "../../types";

let mockRole: "Owner" | "Admin" | "Member" | "Viewer" = "Member";
vi.mock("../../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "author", name: "Author" } }),
}));
vi.mock("../../context/WorkspaceContext", () => ({
  useWorkspace: () => ({ currentWorkspace: { id: "workspace", role: mockRole } }),
}));
vi.mock("../../context/useConfiguration", () => ({ useConfiguration: () => ({}) }));
vi.mock("../../context/useIssueForm", () => ({ useIssueForm: () => undefined }));
vi.mock("./Attachments", () => ({ Attachments: () => null }));
vi.mock("./IssueRelationsPanel", () => ({ IssueRelationsPanel: () => null }));
vi.mock("../ui/Toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const date = "2026-12-01T00:00:00Z";
const issue: Issue = {
  id: "issue", project_id: "project", project_key: "KBX", issue_number: 1, identifier: "KBX-1",
  title: "Test ticket", type: "Task", priority: "Medium",
  status_id: "status", status_name: "Open", status_category: "todo",
  reporter_id: "author", reporter_name: "Author", position: 0,
  created_at: date, updated_at: date, labels: [],
};
const member: WorkspaceMember = {
  user_id: "member", name: "Ada Lee", email: "ada@example.com", role: "Member", joined_at: date,
};

function renderIssue(linkedCommentId?: string) {
  const onIssueUpdated = vi.fn();
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <IssueDetailModal isOpen issue={issue} linkedCommentId={linkedCommentId} statuses={[]} onClose={vi.fn()}
          onIssueUpdated={onIssueUpdated} onIssueDeleted={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return onIssueUpdated;
}

describe("issue detail editors", () => {
  beforeAll(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  });

  beforeEach(() => {
    mockRole = "Member";
    vi.spyOn(api.sprints, "list").mockResolvedValue([]);
    vi.spyOn(api.workspaces, "members").mockResolvedValue([member]);
    vi.spyOn(api.projects.docs, "list").mockResolvedValue([]);
    vi.spyOn(api.comments, "list").mockResolvedValue([]);
  });

  it("posts a quick reply with a member mention without submitting the issue form", async () => {
    const update = vi.spyOn(api.issues, "update").mockResolvedValue(issue);
    const create = vi.spyOn(api.comments, "create").mockImplementation(async (issueId, { body }) => ({
      id: "comment", issue_id: issueId, body, author_id: "author", author_name: "Author",
      created_at: date, updated_at: date,
    }));
    renderIssue();
    fireEvent.click(screen.getByRole("button", { name: "Edit issue" }));
    fireEvent.click(screen.getByRole("button", { name: "Thanks…" }));
    const composer = screen.getByRole("group", { name: "New comment" });
    fireEvent.click(await within(composer).findByRole("button", { name: "Mention Ada Lee" }, { timeout: 10_000 }));
    fireEvent.click(within(composer).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(create).toHaveBeenCalledWith(issue.id, {
      body: expect.stringMatching(/^<p>Thanks!(?: |&nbsp;)+<span data-mention-id="member">@Ada Lee<\/span>/),
    }));
    expect(await screen.findByText("@Ada Lee")).toHaveAttribute("data-mention-id", member.user_id);
    expect(update).not.toHaveBeenCalled();

    const prompt = screen.getByRole("button", { name: "Add a comment…" });
    expect(prompt).toHaveFocus();
    fireEvent.keyDown(prompt, { key: "m" });
    expect(await screen.findByRole("textbox", { name: "Write a comment" }, { timeout: 10_000 })).toBeVisible();
  }, 15_000);

  it("saves an inline description with a member mention", async () => {
    const update = vi.spyOn(api.issues, "update").mockImplementation(async (_id, fields) => ({
      ...issue, description: fields.description,
    }));
    const onUpdated = renderIssue();
    fireEvent.click(screen.getByRole("button", { name: "Add a description…" }));
    const editor = await screen.findByRole("textbox", { name: "Edit description" }, { timeout: 10_000 });
    fireEvent.click(await screen.findByRole("button", { name: "Mention a member or doc" }));
    fireEvent.click(await screen.findByRole("button", { name: "Ada Lee" }));
    expect(editor).toHaveTextContent("@Ada Lee");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(update).toHaveBeenCalledWith(issue.id, {
      description: expect.stringContaining('<span data-mention-id="member">@Ada Lee</span>'),
    }));
    expect(onUpdated).toHaveBeenCalled();
  });

  it("enters edit mode on clicking Edit issue without reusing the button as submit, and saves changes", async () => {
    const update = vi.spyOn(api.issues, "update").mockImplementation(async (_id, fields) => ({
      ...issue, title: fields.title ?? issue.title,
    }));
    const onUpdated = renderIssue();
    const editButton = screen.getByRole("button", { name: "Edit issue" });
    fireEvent.click(editButton);

    // Must not reuse the clicked button DOM node as the Save submit button
    expect(editButton.isConnected).toBe(false);
    const titleInput = screen.getByLabelText("Title");
    expect(titleInput).toHaveValue(issue.title);
    fireEvent.change(titleInput, { target: { value: "Updated ticket" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);

    await waitFor(() => expect(update).toHaveBeenCalledWith(issue.id, { title: "Updated ticket" }));
    expect(onUpdated).toHaveBeenCalled();
  });

  it("only allows workspace owners to delete a ticket while editing", async () => {
    const remove = vi.spyOn(api.issues, "delete").mockResolvedValue(undefined);
    const { unmount } = render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <IssueDetailModal isOpen issue={issue} statuses={[]} onClose={vi.fn()}
            onIssueUpdated={vi.fn()} onIssueDeleted={vi.fn()} />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit issue" }));
    expect(screen.queryByRole("button", { name: "Delete issue" })).not.toBeInTheDocument();
    unmount();

    mockRole = "Owner";
    const onDeleted = vi.fn();
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <IssueDetailModal isOpen issue={issue} statuses={[]} onClose={vi.fn()}
            onIssueUpdated={vi.fn()} onIssueDeleted={onDeleted} />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByRole("button", { name: "Delete issue" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit issue" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete issue" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Delete issue" })[1]);
    await waitFor(() => expect(remove).toHaveBeenCalledWith(issue.id));
    expect(onDeleted).toHaveBeenCalled();
  });

  it("highlights the linked comment when comments load", async () => {
    vi.spyOn(api.comments, "list").mockResolvedValue([
      { id: "older", issue_id: issue.id, body: "Older comment", author_id: "author",
        author_name: "Author", created_at: date, updated_at: date },
      { id: "linked", issue_id: issue.id, body: "Mentioned comment", author_id: "author",
        author_name: "Author", created_at: date, updated_at: date },
    ]);
    renderIssue("linked");

    expect((await screen.findByText("Mentioned comment")).closest("article")).toHaveClass("border-primary/60");
    expect(screen.getByText("Older comment").closest("article")).not.toHaveClass("border-primary/60");
  });

  it("allows adding a flag with an optional reason and removing the flag", async () => {
    const update = vi.spyOn(api.issues, "update").mockResolvedValue({
      ...issue,
      flagged: true,
      flag_reason: "Waiting on API key",
    });
    const onIssueUpdated = vi.fn();

    const { rerender } = render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <IssueDetailModal
            isOpen
            issue={issue}
            statuses={[]}
            onClose={vi.fn()}
            onIssueUpdated={onIssueUpdated}
            onIssueDeleted={vi.fn()}
          />
        </QueryClientProvider>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Add flag" }));
    fireEvent.change(screen.getByLabelText("Flag reason (optional)"), {
      target: { value: "Waiting on API key" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Flag issue" }));

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(issue.id, {
        flagged: true,
        flag_reason: "Waiting on API key",
      }),
    );

    update.mockResolvedValue({ ...issue, flagged: false, flag_reason: null });
    rerender(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <IssueDetailModal
            isOpen
            issue={{ ...issue, flagged: true, flag_reason: "Waiting on API key" }}
            statuses={[]}
            onClose={vi.fn()}
            onIssueUpdated={onIssueUpdated}
            onIssueDeleted={vi.fn()}
          />
        </QueryClientProvider>
      </MemoryRouter>,
    );

    expect(screen.getByText(/Waiting on API key/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Remove flag" })[0]);

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(issue.id, {
        flagged: false,
        flag_reason: null,
      }),
    );
  });

  it("renders the compact breadcrumb header with parent issue and header actions", async () => {
    vi.spyOn(api.issues, "get").mockResolvedValue({
      ...issue,
      id: "epic-18",
      identifier: "KBX-18",
      type: "Epic",
      title: "Parent epic",
    });
    vi.spyOn(api.issues, "interactions").mockResolvedValue({
      watching: true,
      watcher_count: 1,
      watchers: [],
      voted: false,
      vote_count: 0,
    });

    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <IssueDetailModal
            isOpen
            issue={{ ...issue, parent_issue_id: "epic-18" }}
            statuses={[]}
            onClose={vi.fn()}
            onIssueUpdated={vi.fn()}
            onIssueDeleted={vi.fn()}
          />
        </QueryClientProvider>
      </MemoryRouter>,
    );

    const breadcrumb = screen.getByRole("navigation", { name: "Issue breadcrumb" });
    expect(await within(breadcrumb).findByRole("link", { name: "KBX-18" })).toHaveAttribute("href", "/issues/epic-18");
    expect(within(breadcrumb).getByText("KBX-1")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Stop watching issue" })).toHaveTextContent("1");
    expect(screen.getByRole("button", { name: "Copy issue link" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More actions" })).toBeInTheDocument();
  });
});
