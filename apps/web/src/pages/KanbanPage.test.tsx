import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KanbanPage } from "./KanbanPage";
import { api } from "../lib/api";

let workspaceRole: "Owner" | "Admin" | "Member" | "Viewer" = "Owner";

vi.mock("../context/WorkspaceContext", () => ({
  useWorkspace: () => ({
    currentWorkspace: { id: "ws-1", name: "Workspace", role: workspaceRole },
    currentProject: { id: "proj-1", name: "Kanbrix", project_key: "KBX" },
  }),
}));

vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "user-1", name: "Owner" } }),
}));

vi.mock("../context/useLiveBoard", () => ({
  useLiveBoard: vi.fn(),
}));

vi.mock("../context/useIssueForm", () => ({
  useIssueForm: () => ({ fields: [], priorities: [], types: [] }),
}));

vi.mock("../context/useConfiguration", () => ({
  useConfiguration: () => ({ data: undefined }),
}));

vi.mock("./PersonalSettings", () => ({
  useCalendar: () => ({ day: () => "2026-12-01" }),
}));

vi.mock("../components/ui/Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

describe("KanbanPage column editing permissions", () => {
  beforeEach(() => {
    vi.spyOn(api.projects, "get").mockResolvedValue({
      id: "proj-1",
      workspace_id: "ws-1",
      name: "Kanbrix",
      project_key: "KBX",
      issue_counter: 0,
      created_at: "2026-01-01",
      updated_at: "2026-01-01",
      statuses: [
        { id: "st-1", name: "Todo", category: "Todo", position: 0 },
      ],
    });
    vi.spyOn(api.projects.filters, "list").mockResolvedValue([]);
    vi.spyOn(api.projects.boards, "list").mockResolvedValue([
      {
        id: "board-1",
        project_id: "proj-1",
        name: "Board",
        position: 1000,
        filter_params: {},
        is_default: true,
        created_at: "2026-01-01",
        updated_at: "2026-01-01",
      },
    ]);
    vi.spyOn(api.sprints, "list").mockResolvedValue([]);
    vi.spyOn(api.issues, "list").mockResolvedValue([]);
  });

  function renderKanban() {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/board?view=board"]}>
          <KanbanPage
            onIssueClick={vi.fn()}
            onAddIssueToStatus={vi.fn()}
            onIssueCreated={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it("allows workspace Owner to edit board columns", async () => {
    workspaceRole = "Owner";
    renderKanban();
    expect(await screen.findByRole("button", { name: "Edit column Todo" })).toBeInTheDocument();
  });

  it.each(["Admin", "Member", "Viewer"] as const)(
    "does not allow %s to edit board columns",
    async (role) => {
      workspaceRole = role;
      renderKanban();
      await screen.findByRole("heading", { name: "Todo" });
      expect(screen.queryByRole("button", { name: "Edit column Todo" })).not.toBeInTheDocument();
    },
  );

  it("switches boards and applies board filter params in the URL", async () => {
    workspaceRole = "Owner";
    vi.spyOn(api.projects.boards, "list").mockResolvedValue([
      {
        id: "board-1",
        project_id: "proj-1",
        name: "Board",
        position: 1000,
        filter_params: {},
        is_default: true,
        created_at: "2026-01-01",
        updated_at: "2026-01-01",
      },
      {
        id: "board-bugs",
        project_id: "proj-1",
        name: "Bugs",
        position: 2000,
        filter_params: { type: "Bug" },
        is_default: false,
        created_at: "2026-01-01",
        updated_at: "2026-01-01",
      },
    ]);

    renderKanban();
    const switcher = await screen.findByRole("combobox", { name: "Project board" });
    fireEvent.change(switcher, { target: { value: "board-bugs" } });

    await waitFor(() => {
      expect(switcher).toHaveValue("board-bugs");
    });
    expect(api.issues.list).toHaveBeenCalledWith(
      "proj-1",
      expect.objectContaining({ type: "Bug", status_id: "st-1" }),
    );
  });
});
