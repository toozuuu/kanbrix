import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectDocsPage } from "./ProjectDocsPage";
import { api } from "../lib/api";

let workspaceRole: "Owner" | "Admin" | "Member" | "Viewer" = "Member";

vi.mock("../context/WorkspaceContext", () => ({
  useWorkspace: () => ({
    currentWorkspace: { id: "ws-1", name: "Workspace", role: workspaceRole },
    currentProject: { id: "proj-1", name: "Kanbrix", project_key: "KBX" },
  }),
}));

vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1", name: "Member" } }),
}));

vi.mock("../components/ui/Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock("../components/MarkdownEditor", () => ({
  Markdown: ({ text }: { text: string }) => <div data-testid="markdown-view">{text}</div>,
  MarkdownEditor: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (val: string) => void;
  }) => (
    <textarea
      aria-label="Page content"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));

const sampleDocs = [
  {
    id: "doc-1",
    project_id: "proj-1",
    parent_id: null,
    title: "Architecture",
    content: "System overview",
    position: 1000,
    created_by: "u1",
    created_by_name: "Member",
    updated_by: "u1",
    updated_by_name: "Member",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  },
  {
    id: "doc-2",
    project_id: "proj-1",
    parent_id: "doc-1",
    title: "API Guide",
    content: "REST endpoints",
    position: 2000,
    created_by: "u2",
    created_by_name: "Owner",
    updated_by: "u2",
    updated_by_name: "Owner",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  },
];

describe("ProjectDocsPage", () => {
  beforeEach(() => {
    vi.spyOn(api.projects.docs, "list").mockResolvedValue(sampleDocs);
  });

  function renderDocs() {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={client}>
        <ProjectDocsPage />
      </QueryClientProvider>,
    );
  }

  it("renders nested pages and allows members to create a new page", async () => {
    workspaceRole = "Member";
    const createSpy = vi.spyOn(api.projects.docs, "create").mockResolvedValue({
      ...sampleDocs[0],
      id: "doc-3",
      title: "Runbook",
      content: "Deploy steps",
    });

    renderDocs();

    expect(await screen.findByRole("heading", { name: "Architecture" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "API Guide" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "New page" }));
    fireEvent.change(screen.getByLabelText("Page title"), { target: { value: "Runbook" } });
    fireEvent.change(screen.getByLabelText("Page content"), { target: { value: "Deploy steps" } });
    fireEvent.click(screen.getByRole("button", { name: "Create page" }));

    await waitFor(() =>
      expect(createSpy).toHaveBeenCalledWith("proj-1", {
        title: "Runbook",
        content: "Deploy steps",
        parent_id: null,
      }),
    );
  });

  it("disables page creation and editing for Viewers", async () => {
    workspaceRole = "Viewer";
    renderDocs();

    expect(await screen.findByRole("heading", { name: "Architecture" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New page" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Edit" })).toBeDisabled();
  });
});
