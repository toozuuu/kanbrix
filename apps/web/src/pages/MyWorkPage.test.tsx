import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MyWorkPage } from "./MyWorkPage";
import { ToastProvider } from "../components/ui/Toast";
import { api } from "../lib/api";

vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1", name: "Ada", email: "ada@example.com" } }),
}));

vi.mock("../context/WorkspaceContext", () => ({
  useWorkspace: () => ({
    currentWorkspace: { id: "ws1", name: "Engineering", slug: "eng" },
    isLoading: false,
  }),
}));

describe("MyWorkPage", () => {
  it("loads assignments and opens selected issue with its project", async () => {
    vi.spyOn(api.workspaces, "myWork").mockResolvedValueOnce({
      items: [
        {
          id: "i1",
          identifier: "CORE-9",
          title: "Verify webhooks",
          status_name: "In Progress",
          due_date: "2026-12-20T00:00:00Z",
          project_name: "Core",
        },
      ],
      next_offset: null,
    });
    const fullIssue = {
      id: "i1",
      project_id: "p1",
      project_key: "CORE",
      issue_number: 9,
      identifier: "CORE-9",
      title: "Verify webhooks",
      type: "Task" as const,
      priority: "High" as const,
      status_id: "s1",
      status_name: "In Progress",
      status_category: "in_progress",
      reporter_id: "u1",
      reporter_name: "Ada",
      position: 1,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
      labels: [],
    };
    const fullProject = {
      id: "p1",
      workspace_id: "ws1",
      name: "Core",
      project_key: "CORE",
      issue_counter: 9,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    };
    vi.spyOn(api.issues, "get").mockResolvedValueOnce(fullIssue);
    vi.spyOn(api.projects, "get").mockResolvedValueOnce(fullProject);

    const onSelectIssue = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <MyWorkPage onSelectIssue={onSelectIssue} />
        </ToastProvider>
      </QueryClientProvider>,
    );

    const btn = await screen.findByRole("button", { name: /Verify webhooks/i });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(onSelectIssue).toHaveBeenCalledWith(fullIssue, fullProject);
    });
  });
});
