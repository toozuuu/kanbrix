import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectDocsPage } from "./ProjectDocsPage";
import { api } from "../lib/api";
import type { WorkspaceMember } from "../types";

let workspaceRole: "Owner" | "Admin" | "Member" | "Viewer" = "Member";

vi.mock("../context/WorkspaceContext", () => ({
  useWorkspace: () => ({
    currentWorkspace: { id: "ws-1", name: "Workspace", role: workspaceRole },
    currentProject: { id: "proj-1", name: "Kanbrix", project_key: "KBX" },
    projects: [
      { id: "proj-1", name: "Kanbrix", project_key: "KBX" },
      { id: "proj-2", name: "Mobile App", project_key: "MOB" },
    ],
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
    mentionMembers,
    mentionDocs = [],
  }: {
    value: string;
    onChange: (val: string) => void;
    mentionMembers: WorkspaceMember[];
    mentionDocs?: Array<{ id: string }>;
  }) => (
    <textarea
      aria-label="Page content"
      data-members={mentionMembers.map(member => member.user_id).join(",")}
      data-docs={mentionDocs.map(doc => doc.id).join(",")}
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
  beforeAll(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  });

  beforeEach(() => {
    vi.spyOn(api.projects.docs, "list").mockResolvedValue(sampleDocs);
    vi.spyOn(api.workspaces, "members").mockResolvedValue([
      { user_id: "u2", name: "Owner", email: "owner@example.com", role: "Owner", joined_at: "" },
    ]);
  });

  function renderDocs(initialEntry = "/docs") {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <ProjectDocsPage />
        </MemoryRouter>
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
    await waitFor(() => expect(screen.getByLabelText("Page content")).toHaveAttribute("data-members", "u2"));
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

  it("shows a missing linked document without opening another page", async () => {
    renderDocs("/docs?project=proj-1&doc=missing");
    expect(await screen.findByRole("alert")).toHaveTextContent("This document is unavailable.");
    expect(screen.queryByRole("heading", { name: "Architecture" })).toBeNull();
  });

  it("disables page creation and editing for Viewers", async () => {
    workspaceRole = "Viewer";
    renderDocs();

    expect(await screen.findByRole("heading", { name: "Architecture" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New page" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Import .md" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Edit" })).toBeDisabled();
  });

  it("imports a markdown file using its top heading as the page title", async () => {
    workspaceRole = "Member";
    const createSpy = vi.spyOn(api.projects.docs, "create").mockResolvedValue({
      ...sampleDocs[0],
      id: "doc-4",
      title: "Deployment Guide",
      content: "Step 1: Build",
    });

    renderDocs();
    await screen.findByRole("heading", { name: "Architecture" });

    const input = screen.getByLabelText("Import markdown files") as HTMLInputElement;
    const file = new File(["# Deployment Guide\n\nStep 1: Build"], "deploy.md", {
      type: "text/markdown",
    });
    Object.defineProperty(file, "text", {
      value: () => Promise.resolve("# Deployment Guide\n\nStep 1: Build"),
    });

    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() =>
      expect(createSpy).toHaveBeenCalledWith("proj-1", {
        title: "Deployment Guide",
        content: "Step 1: Build",
        parent_id: null,
      }),
    );
  });

  it("supports sharing doc links via ?doc= and copying link or exporting", async () => {
    workspaceRole = "Viewer";
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const createObjectURL = vi.fn(() => "blob:mock");
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });

    renderDocs("/docs?doc=doc-2");

    expect(await screen.findByRole("heading", { name: "API Guide" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/docs?project=proj-1&doc=doc-2`),
    );

    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(screen.getByRole("menuitem", { name: "Export to Word" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Export to PDF" })).toBeInTheDocument();
    const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      fireEvent.click(screen.getByRole("menuitem", { name: "Export to Markdown" }));
      expect(download).toHaveBeenCalledOnce();
      expect(createObjectURL).toHaveBeenCalledOnce();
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock");
    } finally {
      download.mockRestore();
    }
  });

  it("loads version history and restores a previous version", async () => {
    workspaceRole = "Member";
    vi.spyOn(api.projects.docs, "versions").mockResolvedValue([
      {
        id: "ver-2",
        doc_id: "doc-1",
        project_id: "proj-1",
        version_number: 2,
        title: "Architecture",
        content: "Updated overview",
        created_by: "u1",
        created_by_name: "Member",
        created_at: "2026-12-01T01:00:00Z",
      },
      {
        id: "ver-1",
        doc_id: "doc-1",
        project_id: "proj-1",
        version_number: 1,
        title: "Architecture",
        content: "Initial overview",
        created_by: "u1",
        created_by_name: "Member",
        created_at: "2026-12-01T00:00:00Z",
      },
    ]);
    const restoreSpy = vi
      .spyOn(api.projects.docs, "restoreVersion")
      .mockResolvedValue(sampleDocs[0]);

    renderDocs();
    await screen.findByRole("heading", { name: "Architecture" });

    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(await screen.findByText("v1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /v1/i }));
    expect(screen.getByTestId("markdown-view")).toHaveTextContent("Initial overview");

    fireEvent.click(screen.getByRole("button", { name: "Restore this version" }));
    await waitFor(() =>
      expect(restoreSpy).toHaveBeenCalledWith("proj-1", "doc-1", "ver-1"),
    );
  });

  it("allows only doc author, owner, and admin to delete a page", async () => {
    workspaceRole = "Member";
    const view1 = renderDocs("/docs?doc=doc-1");
    expect(await screen.findByRole("heading", { name: "Architecture" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete page" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "API Guide" }));
    expect(await screen.findByRole("heading", { name: "API Guide" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete page" })).not.toBeInTheDocument();
    view1.unmount();

    workspaceRole = "Admin";
    const view2 = renderDocs("/docs?doc=doc-2");
    expect(await screen.findByRole("heading", { name: "API Guide" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete page" })).toBeInTheDocument();
    view2.unmount();

    workspaceRole = "Viewer";
    renderDocs("/docs?doc=doc-1");
    expect(await screen.findByRole("heading", { name: "Architecture" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete page" })).not.toBeInTheDocument();
  });

  it("allows moving a doc to another project in the workspace", async () => {
    workspaceRole = "Member";
    const moveSpy = vi.spyOn(api.projects.docs, "move").mockResolvedValue({
      id: "doc-1",
      project_id: "proj-2",
      parent_id: null,
      title: "Architecture",
      content: "# Architecture",
      position: 1000,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    });

    renderDocs("/docs?doc=doc-1");
    expect(await screen.findByRole("heading", { name: "Architecture" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(screen.getByRole("heading", { name: 'Move "Architecture"' })).toBeInTheDocument();
    expect(screen.getByLabelText("Target project")).toHaveValue("proj-2");

    fireEvent.click(screen.getByRole("button", { name: "Move page" }));
    await waitFor(() =>
      expect(moveSpy).toHaveBeenCalledWith("proj-1", "doc-1", { target_project_id: "proj-2" }),
    );
  });
});
