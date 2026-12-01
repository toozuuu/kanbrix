import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ComponentsAndFormsPanel } from "./ComponentsAndFormsPanel";
import { api } from "../lib/api";

vi.mock("./ui/Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

function renderPanel() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ComponentsAndFormsPanel projectId="proj-1" workspaceId="ws-1" />
    </QueryClientProvider>,
  );
}

describe("ComponentsAndFormsPanel", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(api.workspaces, "members").mockResolvedValue([
      {
        user_id: "u-1",
        name: "Ada Lovelace",
        email: "ada@example.com",
        role: "Owner",
        joined_at: "2026-01-01T00:00:00Z",
      },
    ]);
  });

  it("lists and creates project components", async () => {
    vi.spyOn(api.components, "list").mockResolvedValue([
      {
        id: "comp-1",
        project_id: "proj-1",
        name: "Auth API",
        description: "Authentication services",
        lead_name: "Ada Lovelace",
        issue_count: 4,
      },
    ]);
    vi.spyOn(api.forms, "list").mockResolvedValue([]);
    const createSpy = vi.spyOn(api.components, "create").mockResolvedValue({
      id: "comp-2",
      project_id: "proj-1",
      name: "Billing",
    });

    renderPanel();

    expect(await screen.findByText("Auth API")).toBeInTheDocument();
    expect(screen.getByText("4 issues")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /New component/i }));
    fireEvent.change(screen.getByLabelText("Component name"), { target: { value: "Billing" } });
    fireEvent.click(screen.getByRole("button", { name: "Create component" }));

    await waitFor(() =>
      expect(createSpy).toHaveBeenCalledWith("proj-1", {
        name: "Billing",
        description: undefined,
        lead_user_id: null,
      }),
    );
  });

  it("switches to Intake Forms tab and creates a form", async () => {
    vi.spyOn(api.components, "list").mockResolvedValue([]);
    vi.spyOn(api.forms, "list").mockResolvedValue([
      {
        id: "form-1",
        project_id: "proj-1",
        slug: "bug-intake",
        title: "Bug Intake",
        default_type: "Bug",
        default_priority: "High",
        is_public: true,
        enabled: true,
      },
    ]);
    const createFormSpy = vi.spyOn(api.forms, "create").mockResolvedValue({
      id: "form-2",
      project_id: "proj-1",
      slug: "feature-req",
      title: "Feature Requests",
      default_type: "Task",
      default_priority: "Medium",
      is_public: true,
      enabled: true,
    });

    renderPanel();

    fireEvent.click(screen.getByRole("tab", { name: /Intake Forms/i }));
    expect(await screen.findByText("Bug Intake")).toBeInTheDocument();
    expect(screen.getByText("/forms/bug-intake")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /New form/i }));
    fireEvent.change(screen.getByLabelText("Form title"), { target: { value: "Feature Requests" } });
    fireEvent.click(screen.getByRole("button", { name: "Create form" }));

    await waitFor(() =>
      expect(createFormSpy).toHaveBeenCalledWith("proj-1", {
        title: "Feature Requests",
        description: undefined,
        default_type: "Task",
        default_priority: "Medium",
        is_public: true,
        enabled: true,
      }),
    );
  });
});
