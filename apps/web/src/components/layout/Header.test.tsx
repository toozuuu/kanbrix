import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Header } from "./Header";
import { api } from "../../lib/api";

vi.mock("../../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "recipient" } }),
}));
vi.mock("../../context/WorkspaceContext", () => ({
  useWorkspace: () => ({ currentWorkspace: { id: "workspace", role: "Member" } }),
}));
vi.mock("../../context/useConfiguration", () => ({ useConfiguration: () => ({}) }));
vi.mock("../ui/Toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const issue = "91aa4bab-e752-4b5a-b362-c9cb5fedf104";
const comment = "9a7d89bf-9d5a-45b7-9be7-c0620cf9f918";
const project = "6a4ef125-65cc-4fea-8e24-9ca01eb5ac71";
const doc = "0158e6e3-1ad5-4e56-96b6-64b1b8c395d6";

function Location() {
  const { pathname, search } = useLocation();
  return <output aria-label="Current URL">{pathname}{search}</output>;
}

describe("mention notifications", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["issue.mention", { issue_id: issue }, `/issues/${issue}`],
    ["comment.mention", { issue_id: issue, comment_id: comment }, `/issues/${issue}?comment=${comment}`],
    ["doc.mention", { project_id: project, doc_id: doc }, `/docs?project=${project}&doc=${doc}`],
  ])("opens the %s destination and marks the notification read", async (type, payload, destination) => {
    const list = vi.spyOn(api.notifications, "list").mockResolvedValue([]);
    const markRead = vi.spyOn(api.notifications, "markRead").mockResolvedValue();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/kanban"]}>
          <Header sidebarCollapsed={false} onOpenCreateIssue={vi.fn()} onOpenCommandPalette={vi.fn()}
            onOpenKeyboardShortcuts={vi.fn()} onOpenMcpConnect={vi.fn()} />
          <Location />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(client.getQueryState(["notifications", "recipient"])?.status).toBe("success"));
    list.mockResolvedValue([{
      id: "mention", recipient_id: "recipient", actor_name: "Ada", type,
      payload: { ...payload, title: "Release checklist" },
      created_at: "2026-12-01T00:00:00Z",
    }]);

    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    const link = await screen.findByRole("link", { name: /Ada mentioned you.*Release checklist/ });
    expect(link).toHaveAttribute("href", destination);
    fireEvent.click(link);

    expect(screen.getByLabelText("Current URL")).toHaveTextContent(destination as string);
    expect(markRead).toHaveBeenCalledWith("mention");
    expect(screen.getByRole("button", { name: "Notifications" })).toHaveAttribute("aria-expanded", "false");
  });
});
