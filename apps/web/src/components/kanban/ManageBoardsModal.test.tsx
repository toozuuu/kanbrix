import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ManageBoardsModal } from "./ManageBoardsModal";
import { api } from "../../lib/api";
import type { ProjectBoard } from "../../types";

vi.mock("../../context/useIssueForm", () => ({
  useIssueForm: () => ({
    fields: [],
    priorities: ["Low", "Medium", "High", "Urgent"],
    types: ["Task", "Bug", "Story", "Epic"],
  }),
}));

vi.mock("../ui/Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const baseBoards: ProjectBoard[] = [
  {
    id: "board-1",
    project_id: "proj-1",
    name: "Board",
    description: "Main delivery board",
    position: 1000,
    filter_params: {},
    is_default: true,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  },
  {
    id: "board-2",
    project_id: "proj-1",
    name: "Bug Triage",
    description: "Incoming bugs",
    position: 2000,
    filter_params: { type: "Bug", priority: "High" },
    is_default: false,
    created_at: "2026-01-02T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
  },
];

describe("ManageBoardsModal", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(api.sprints, "list").mockResolvedValue([
      {
        id: "sp-1",
        project_id: "proj-1",
        name: "Sprint 1",
        status: "active",
        created_at: "2026-01-01T00:00:00Z",
      },
    ]);
    vi.spyOn(api.labels, "list").mockResolvedValue([
      { id: "lb-1", name: "Backend", color: "#2563eb" },
    ]);
  });

  function renderModal(props: Partial<React.ComponentProps<typeof ManageBoardsModal>> = {}) {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={client}>
        <ManageBoardsModal
          isOpen={true}
          onClose={vi.fn()}
          projectId="proj-1"
          projectName="Kanbrix"
          workspaceId="ws-1"
          boards={baseBoards}
          activeBoardId="board-1"
          onSelectBoard={vi.fn()}
          {...props}
        />
      </QueryClientProvider>,
    );
  }

  it("lists boards with descriptions and saved filter summaries", async () => {
    renderModal();
    expect(screen.getByText("2 boards in this project")).toBeInTheDocument();
    expect(screen.getByText("Main delivery board")).toBeInTheDocument();
    expect(screen.getByText("Bug Triage")).toBeInTheDocument();
    expect(screen.getByText("Type: Bug")).toBeInTheDocument();
    expect(screen.getByText("Priority: High")).toBeInTheDocument();
  });

  it("creates a new board with description and configured filters", async () => {
    const created: ProjectBoard = {
      id: "board-3",
      project_id: "proj-1",
      name: "Backend Urgent",
      description: "Critical backend work",
      position: 3000,
      filter_params: { type: "Bug", priority: "Urgent", labels: "lb-1" },
      is_default: false,
      created_at: "2026-01-03T00:00:00Z",
      updated_at: "2026-01-03T00:00:00Z",
    };
    const createSpy = vi.spyOn(api.projects.boards, "create").mockResolvedValue(created);
    const onSelectBoard = vi.fn();

    renderModal({ onSelectBoard });

    fireEvent.click(screen.getByRole("button", { name: "New board" }));
    fireEvent.change(screen.getByLabelText("Board name"), { target: { value: "Backend Urgent" } });
    fireEvent.change(screen.getByLabelText("Description (optional)"), {
      target: { value: "Critical backend work" },
    });
    fireEvent.change(screen.getByLabelText("Board filter issue type"), { target: { value: "Bug" } });
    fireEvent.change(screen.getByLabelText("Board filter priority"), { target: { value: "Urgent" } });
    const labelButton = await screen.findByRole("button", { name: "Backend" });
    fireEvent.click(labelButton);

    fireEvent.click(screen.getByRole("button", { name: "Create board" }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith("proj-1", {
        name: "Backend Urgent",
        description: "Critical backend work",
        filter_params: { type: "Bug", priority: "Urgent", labels: "lb-1" },
        is_default: undefined,
      });
    });
    expect(onSelectBoard).toHaveBeenCalledWith(created);
  });

  it("reorders boards by updating their positions", async () => {
    const updateSpy = vi
      .spyOn(api.projects.boards, "update")
      .mockImplementation(async (_projectId, boardId, patch) => {
        const orig = baseBoards.find((b) => b.id === boardId)!;
        return { ...orig, ...patch, description: orig.description };
      });

    renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Move Bug Triage up" }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith("proj-1", "board-2", { position: 1000 });
      expect(updateSpy).toHaveBeenCalledWith("proj-1", "board-1", { position: 2000 });
    });
  });

  it("disables deleting when only one board exists", () => {
    renderModal({ boards: [baseBoards[0]] });
    expect(screen.getByRole("button", { name: "Delete board Board" })).toBeDisabled();
  });
});
