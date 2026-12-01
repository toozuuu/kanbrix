import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MembersPage } from "./MembersPage";
import { api } from "../lib/api";

let workspace = {
  id: "A",
  name: "A",
  slug: "a",
  owner_id: "owner-1",
  role: "Owner" as const,
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
};
const refreshWorkspaces = vi.fn(async () => undefined);

vi.mock("../context/WorkspaceContext", () => ({
  useWorkspace: () => ({
    currentWorkspace: workspace,
    refreshWorkspaces,
  }),
}));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: workspace.owner_id } }),
}));
vi.mock("../components/ui/Toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

describe("MembersPage", () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    workspace = {
      id: "A",
      name: "A",
      slug: "a",
      owner_id: "owner-1",
      role: "Owner",
      created_at: "2026-01-01",
      updated_at: "2026-01-01",
    };
    refreshWorkspaces.mockClear();
  });

  it("keeps the selected workspace's members when an older request finishes last", async () => {
    const member = (name: string) => ({
      user_id: name,
      name,
      email: name + "@example.test",
      role: "Member" as const,
      joined_at: "2026-01-01",
    });
    type List = Awaited<ReturnType<typeof api.workspaces.members>>;
    let finishFirst!: (rows: List) => void;
    const first = new Promise<List>((resolve) => {
      finishFirst = resolve;
    });
    const request = vi
      .spyOn(api.workspaces, "members")
      .mockImplementation((id) => (id === "A" ? first : Promise.resolve([member("Bea")])));
    const client = new QueryClient();
    const page = () => (
      <QueryClientProvider client={client}>
        <MembersPage />
      </QueryClientProvider>
    );
    try {
      const view = render(page());
      await waitFor(() => expect(request).toHaveBeenCalledWith("A"));
      workspace = { ...workspace, id: "B", name: "B", slug: "b" };
      view.rerender(page());
      await screen.findByText("Bea");
      await act(async () => {
        finishFirst([member("Ana")]);
        await first;
      });
      expect(screen.queryByText("Ana")).not.toBeInTheDocument();
      expect(screen.getByText("Bea")).toBeInTheDocument();
    } finally {
      request.mockRestore();
      client.clear();
      workspace = {
        id: "A",
        name: "A",
        slug: "a",
        owner_id: "owner-1",
        role: "Owner",
        created_at: "2026-01-01",
        updated_at: "2026-01-01",
      };
    }
  });

  it("lets the owner transfer workspace ownership to another member", async () => {
    vi.spyOn(api.workspaces, "members").mockResolvedValue([
      {
        user_id: "owner-1",
        name: "Owner",
        email: "owner@example.test",
        role: "Owner",
        joined_at: "2026-01-01",
      },
      {
        user_id: "member-2",
        name: "Alex",
        email: "alex@example.test",
        role: "Member",
        joined_at: "2026-01-01",
      },
    ]);
    const transfer = vi.spyOn(api.workspaces, "transferOwnership").mockResolvedValue();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
      render(
        <QueryClientProvider client={client}>
          <MembersPage />
        </QueryClientProvider>,
      );
      fireEvent.click(await screen.findByRole("button", { name: "Transfer ownership to Alex" }));
      fireEvent.click(screen.getByRole("button", { name: "Transfer ownership" }));
      await waitFor(() => expect(transfer).toHaveBeenCalledWith("A", "member-2"));
      expect(refreshWorkspaces).toHaveBeenCalled();
    } finally {
      transfer.mockRestore();
      client.clear();
    }
  });
});
