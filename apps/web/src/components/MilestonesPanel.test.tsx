import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { milestonesApi } from "../lib/api/forgeDevHub";
import { MilestonesPanel } from "./MilestonesPanel";

vi.mock("./ui/Toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock("../context/useConfiguration", () => ({
  useConfiguration: () => ({
    calendar: { week_starts_on: 0, weekend_days: [0, 6] },
    dateFormat: "yyyy-MM-dd",
  }),
}));

vi.mock("../lib/api/forgeDevHub", () => ({
  milestonesApi: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
}));

it("renders empty state and creates a milestone", async () => {
  vi.mocked(milestonesApi.list).mockResolvedValueOnce([]).mockResolvedValueOnce([
    {
      id: "ms-1",
      project_id: "proj-1",
      title: "Q1 Launch",
      description: "Core forge features",
      due_date: "2026-12-31T00:00:00Z",
      state: "open",
      closed_at: null,
      open_issues: 3,
      closed_issues: 1,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    },
  ]);
  vi.mocked(milestonesApi.create).mockResolvedValueOnce({
    id: "ms-1",
    project_id: "proj-1",
    title: "Q1 Launch",
    state: "open",
    open_issues: 0,
    closed_issues: 0,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  });

  render(
    <QueryClientProvider client={new QueryClient()}>
      <MilestonesPanel projectId="proj-1" />
    </QueryClientProvider>,
  );

  expect(await screen.findByText("No milestones yet")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Create first milestone" }));

  fireEvent.change(screen.getByLabelText("Milestone title"), {
    target: { value: "Q1 Launch" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create milestone" }));

  await waitFor(() =>
    expect(milestonesApi.create).toHaveBeenCalledWith("proj-1", {
      title: "Q1 Launch",
      description: undefined,
      due_date: undefined,
    }),
  );
  expect(await screen.findByText("Q1 Launch")).toBeInTheDocument();
  expect(screen.getByRole("progressbar", { name: "Q1 Launch progress" })).toHaveAttribute(
    "aria-valuenow",
    "25",
  );
});
