import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { request } from "../lib/api/client";
import { AutomationStudio } from "./AutomationStudio";
import { AssistantReview } from "./issues/AssistantReview";
import { FailedAttempt, readJUnit } from "./issues/IssueEvidence";
import { capacity, forecast } from "./PlanningTools";
import { templates, WorkspaceApps } from "./WorkspaceApps";

vi.mock("../lib/api/client", async (original) => ({
  ...(await original<typeof import("../lib/api/client")>()),
  request: vi.fn(),
}));
describe("Delivery and planning", () => {
  it("creates a linked defect preserving the requirement visibility without copying failure logs", async () => {
    vi.mocked(request).mockResolvedValueOnce({ id: "defect", identifier: "OPS-2" });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <FailedAttempt
          requirement={{
            id: "source",
            project_id: "proj",
            identifier: "OPS-1",
            priority: "High",
            security_level: "admins",
          }}
          initialStatus="todo"
          test={{ suite: "Release", title: "Boot" }}
          result={{ id: "attempt", build: "v1" }}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText("Report linked defect"));
    fireEvent.click(screen.getByText("Create linked bug"));
    expect(await screen.findByText("Open linked defect OPS-2")).toBeInTheDocument();
    const [url, opts] = vi.mocked(request).mock.calls.slice(-1)[0];
    expect(url).toBe("/projects/proj/issues");
    expect(JSON.parse(String(opts?.body))).toMatchObject({
      type: "Bug",
      security_level: "admins",
      links: [{ target_identifier: "OPS-1", link_type: "relates_to" }],
    });
  });
  it("uses the historical trigger and clock without inventing fields or publishing the draft", async () => {
    vi.mocked(request).mockResolvedValueOnce([]);
    const at = "2026-03-01T10:00:00Z";
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AutomationStudio
          workspace="ws"
          rule={{
            id: "test",
            name: "Urgent",
            enabled: true,
            trigger: "issue.created",
            action_type: "add_label",
            action_config: { label: "Review" },
            created_at: at,
          }}
          history={[
            {
              id: "3",
              rule_id: "test",
              rule_name: "Urgent",
              action_type: "add_label",
              trigger: "issue.created",
              created_at: at,
              status: "failed",
              sample: { priority: "Low", labels: ["Release"], resolved: false },
            },
            {
              id: "2",
              rule_id: "test",
              rule_name: "Urgent",
              action_type: "add_label",
              trigger: "issue.created",
              created_at: at,
              status: "succeeded",
            },
          ]}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText(/Edit, compare/));
    const option = await screen.findByRole("option", { name: /succeeded/ });
    fireEvent.change(option.closest("select")!, { target: { value: "2" } });
    expect(JSON.parse((screen.getByLabelText(/Sample event/) as HTMLTextAreaElement).value)).toEqual({
      trigger: "issue.created",
      at,
    });
    fireEvent.change(option.closest("select")!, { target: { value: "3" } });
    expect(JSON.parse((screen.getByLabelText(/Sample event/) as HTMLTextAreaElement).value)).toEqual({
      trigger: "issue.created",
      at,
      priority: "Low",
      labels: ["Release"],
      resolved: false,
    });
    fireEvent.change(screen.getByLabelText("Draft name"), { target: { value: "Revised" } });
    expect(JSON.parse((screen.getByLabelText("Draft JSON") as HTMLTextAreaElement).value).name).toBe("Revised");
    expect(vi.mocked(request).mock.calls.slice(-1)[0][0]).toBe("/workspaces/ws/automations/test/versions");
  });
  it("uses median throughput and marks sparse or zero history unknown", () => {
    expect(forecast(21, [4, 5, 50])).toContain("5 sprints");
    expect(forecast(12, [4, 5])).toMatch(/^Unknown/);
    expect(forecast(12, [0, 0, 1])).toMatch(/^Unknown/);
    // Predict 10 from [4, 6, 8] and 2 from [10, 4, 6, 8].
    const history = [2, 10, 4, 6, 8];
    expect(forecast(20, history)).toContain("4.5 items across 2");
    expect(forecast(20, history)).toContain("2–10 sprints");
    expect(history[0]).toBe(2);
    expect(forecast(20, [0, 2, 3, 4])).toContain("no upper bound");
  });
  it("handles over-allocation, leave and approved cost independently", () => {
    const base = { project: "A", percent: 60, id: "a", kind: "allocation", rate_cents: 2000, approved_at: null };
    const allocations = [base, { ...base, id: "b", project: "B", percent: 50 }];
    expect(capacity(allocations, 1).overload).toBe(10);
    expect(
      capacity(
        [
          ...allocations,
          { ...base, kind: "leave", percent: 25 },
          { ...base, kind: "timesheet", approved_at: "2027-01-01" },
        ],
        2,
      ),
    ).toEqual({ assigned: 110, overload: 35, available: 75, approved: 9600 });
  });
  it("maps nested JUnit reports and rejects ambiguous input", () => {
    expect(
      readJUnit(
        '<testsuites><testsuite name="auth"><testcase name="ok"/><testcase name="expired"><failure message="expired"/></testcase><testcase name="later"><skipped/></testcase></testsuite></testsuites>',
      ).map((t) => t.outcome),
    ).toEqual(["passed", "failed", "skipped"]);
    expect(() => readJUnit("<!DOCTYPE testsuite><testsuite/>")).toThrow();
    expect(() => readJUnit('<testsuite><testcase name="a"/><testcase name="a"/></testsuite>')).toThrow();
  });
  it("requires a migration preview before a procurement schema can be published", async () => {
    vi.mocked(request).mockResolvedValueOnce([]).mockResolvedValueOnce({ records: 4, incompatible: 1 });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WorkspaceApps workspace="demo" admin />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByText("Application builder"));
    const publish = screen.getByText("Publish v1");
    expect(publish).toBeDisabled();
    fireEvent.click(screen.getByText("Preview migration"));
    expect(await screen.findByText(/1 require migration/)).toBeInTheDocument();
    expect(publish).toBeDisabled();
    expect(templates.procurement.fields.find((f) => f.key === "cost")?.restricted).toBe(true);
  });
  it("shows only draft controls to a non-reviewer when the model is unavailable", async () => {
    vi.mocked(request).mockResolvedValueOnce([]);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AssistantReview workspace="demo" issue="a" version="time" user="agent" admin={false} ready={false} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText("Assistant review"));
    expect(await screen.findByText(/AI unavailable/)).toBeDisabled();
    expect(screen.getByText("Submit for review")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Proposed internal note"), { target: { value: "Manual evidence" } });
    expect(screen.getByText("Submit for review")).toBeEnabled();
    expect(screen.queryByText("Apply as internal note")).toBeNull();
  });
});
