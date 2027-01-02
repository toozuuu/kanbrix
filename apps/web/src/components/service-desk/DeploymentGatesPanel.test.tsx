import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../ui/Toast";
import { DeploymentGatesPanel } from "./DeploymentGatesPanel";
import { serviceDeskApi } from "../../lib/serviceDeskApi";

vi.mock("../../context/useConfiguration", () => ({
  useConfiguration: () => ({ data: undefined }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("DeploymentGatesPanel", () => {
  it("renders blocked deployment reason, next action, and allows re-evaluation", async () => {
    vi.spyOn(serviceDeskApi.changes, "listEnvironments").mockResolvedValue([
      {
        id: "env-1",
        project_id: "proj-1",
        name: "Production",
        slug: "production",
        is_protected: true,
        require_change_request: true,
        require_approval: true,
        require_checks: true,
        enforce_freezes: true,
        required_check_contexts: ["ci/test"],
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
    ]);
    vi.spyOn(serviceDeskApi.changes, "listDeploymentJobs").mockResolvedValue([
      {
        job_id: "job-1",
        run_id: "run-1",
        repository_id: "repo-1",
        repository_name: "app-repo",
        run_number: 4,
        workflow_name: "Deploy Production",
        job_name: "deploy-prod",
        job_kind: "deployment",
        target_environment: "production",
        change_request_issue_id: "iss-1",
        change_identifier: "OPS-12",
        commit_sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        status: "queued",
        gate_status: "blocked",
        blocked_reason: "Blocked by active change freeze: Holiday Freeze",
        blocked_next_action: "Wait for the active freeze window to end.",
        created_at: "2027-01-01T00:00:00Z",
      },
    ]);
    vi.spyOn(serviceDeskApi.changes, "listDeploymentDecisions").mockResolvedValue([]);
    vi.spyOn(serviceDeskApi.queues, "listIssues").mockResolvedValue([]);
    const reevalSpy = vi
      .spyOn(serviceDeskApi.changes, "reevaluateRun")
      .mockResolvedValue({});

    render(
      <ToastProvider>
        <DeploymentGatesPanel projectId="proj-1" onChanged={vi.fn()} />
      </ToastProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Blocked by active change freeze: Holiday Freeze/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Wait for the active freeze window to end/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Re-evaluate/i }));
    await waitFor(() => {
      expect(reevalSpy).toHaveBeenCalledWith("repo-1", "run-1");
    });
  });
});
