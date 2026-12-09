import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { ProjectEmptyState } from "./ProjectEmptyState";
import { ToastProvider } from "./Toast";

const workspace = {
  currentWorkspace: { id: "A", name: "Platform", role: "Owner" },
  isLoading: false,
  workspaceStatus: "ready",
  projectStatus: "loading",
  projects: [{ id: "P" }],
  refreshProjects: vi.fn(),
  refreshWorkspaces: vi.fn(),
};
vi.mock("../../context/WorkspaceContext", () => ({ useWorkspace: () => workspace }));
vi.mock("../../context/useConfiguration", () => ({ useConfiguration: () => ({}) }));

const queryClient = new QueryClient();
const page = () => (
  <QueryClientProvider client={queryClient}>
    <MemoryRouter>
      <ToastProvider>
        <ProjectEmptyState />
      </ToastProvider>
    </MemoryRouter>
  </QueryClientProvider>
);

beforeEach(() => {
  workspace.currentWorkspace.role = "Owner";
  workspace.projectStatus = "loading";
  workspace.projects = [{ id: "P" }];
});

it("waits for the project request before offering empty-state navigation", () => {
  const view = render(page());
  expect(screen.getByRole("status")).toHaveTextContent("Loading projects");
  expect(screen.queryByRole("link")).toBeNull();
  workspace.projectStatus = "error";
  view.rerender(page());
  screen.getByRole("button", { name: "Retry" }).click();
  expect(workspace.refreshProjects).toHaveBeenCalledOnce();
  workspace.projectStatus = "ready";
  view.rerender(page());
  expect(screen.getByRole("link", { name: "View projects" })).toHaveAttribute("href", "/projects");
});

it("offers direct first-project actions to the owner and guidance to viewers", () => {
  workspace.projectStatus = "ready";
  workspace.projects = [];
  const view = render(page());
  expect(screen.getByRole("heading", { name: "Set up your first project" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Create project" })).toHaveAttribute("href", "/projects?new=1");
  expect(screen.getByRole("link", { name: "Import from Jira" })).toHaveAttribute(
    "href", "/settings?view=integrations&panel=import&provider=jira",
  );
  expect(screen.getByRole("button", { name: "Load sample project" })).toBeVisible();

  workspace.currentWorkspace.role = "Viewer";
  view.rerender(page());
  expect(screen.getByRole("heading", { name: "No projects yet" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "Create project" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Import from Jira" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Load sample project" })).not.toBeInTheDocument();
});
