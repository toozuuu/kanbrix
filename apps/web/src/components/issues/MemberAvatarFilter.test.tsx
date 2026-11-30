import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemberAvatarFilter } from "./MemberAvatarFilter";
import { api } from "../../lib/api";

vi.mock("../../context/WorkspaceContext", () => ({
  useWorkspace: () => ({
    currentWorkspace: { id: "ws-1", name: "Workspace", role: "Owner" },
  }),
}));

const sampleMembers = [
  { user_id: "u1", name: "Alice One", email: "a@test.dev", role: "Owner" as const, joined_at: "2026-01-01" },
  { user_id: "u2", name: "Bob Two", email: "b@test.dev", role: "Admin" as const, joined_at: "2026-01-01" },
  { user_id: "u3", name: "Carol Three", email: "c@test.dev", role: "Member" as const, joined_at: "2026-01-01" },
  { user_id: "u4", name: "Dan Four", email: "d@test.dev", role: "Member" as const, joined_at: "2026-01-01" },
  { user_id: "u5", name: "Eve Five", email: "e@test.dev", role: "Member" as const, joined_at: "2026-01-01" },
  { user_id: "u6", name: "Namal Fernando", email: "f@test.dev", role: "Member" as const, joined_at: "2026-01-01" },
  { user_id: "u7", name: "Nirosha Jayasundara", email: "g@test.dev", role: "Member" as const, joined_at: "2026-01-01" },
];

describe("MemberAvatarFilter", () => {
  beforeEach(() => {
    vi.spyOn(api.workspaces, "members").mockResolvedValue(sampleMembers);
  });

  function renderFilter(
    selectedIds: string[] = [],
    includeUnassigned = false,
    onToggleMember = vi.fn(),
    onToggleUnassigned = vi.fn(),
  ) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <MemberAvatarFilter
          selectedIds={selectedIds}
          includeUnassigned={includeUnassigned}
          onToggleMember={onToggleMember}
          onToggleUnassigned={onToggleUnassigned}
        />
      </QueryClientProvider>,
    );
  }

  it("renders unassigned, first 5 avatars, and +2 overflow dropdown", async () => {
    const onToggleMember = vi.fn();
    const onToggleUnassigned = vi.fn();

    renderFilter(["u2"], false, onToggleMember, onToggleUnassigned);

    const unassignedBtn = await screen.findByRole("button", { name: "Filter by Unassigned" });
    fireEvent.click(unassignedBtn);
    expect(onToggleUnassigned).toHaveBeenCalledOnce();

    const aliceBtn = await screen.findByRole("button", { name: "Filter by Alice One" });
    fireEvent.click(aliceBtn);
    expect(onToggleMember).toHaveBeenCalledWith("u1");

    const moreBtn = screen.getByRole("button", { name: "Show 2 more members" });
    expect(moreBtn).toHaveTextContent("+2");
    fireEvent.click(moreBtn);

    const namalCheckbox = screen.getByRole("checkbox", { name: /Namal Fernando/i });
    fireEvent.click(namalCheckbox);
    expect(onToggleMember).toHaveBeenCalledWith("u6");
  });
});
