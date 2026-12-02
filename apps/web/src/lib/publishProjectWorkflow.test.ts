import { beforeEach, describe, expect, it, vi } from "vitest";
import { editBoardColumn, loadProjectWorkflow, publishProjectWorkflow } from "./publishProjectWorkflow";
import * as apiModule from "./api";
import type { Workflow } from "../context/useWorkflow";

const sampleWorkflow: Workflow = {
  revision: 3,
  admin: true,
  editable: true,
  columns: [
    { id: "c1", name: "Todo", category: "Todo", issues: 2, wip_limit: null },
    { id: "c2", name: "Done", category: "Done", issues: 1, wip_limit: 5 },
  ],
  transitions: [],
  sprints: true,
  delegates: [],
  form: { hidden_fields: [], types: [], priorities: [] },
};

describe("publishProjectWorkflow", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("loads and publishes a workflow via PUT", async () => {
    const req = vi.spyOn(apiModule, "request").mockResolvedValueOnce(sampleWorkflow).mockResolvedValueOnce({});

    const loaded = await loadProjectWorkflow("proj-1");
    expect(loaded).toEqual(sampleWorkflow);
    expect(req).toHaveBeenCalledWith("/projects/proj-1/workflow");

    await publishProjectWorkflow("proj-1", sampleWorkflow, sampleWorkflow.columns);
    expect(req).toHaveBeenLastCalledWith(
      "/projects/proj-1/workflow",
      expect.objectContaining({ method: "PUT" }),
    );
  });

  it("edits an existing board column and rejects non-editable or missing columns", async () => {
    const req = vi
      .spyOn(apiModule, "request")
      .mockResolvedValueOnce(sampleWorkflow)
      .mockResolvedValueOnce({});

    await editBoardColumn("proj-1", "c1", { name: "Backlog", category: "Backlog" });
    const putBody = JSON.parse((req.mock.calls[1][1] as RequestInit).body as string);
    expect(putBody.columns[0]).toMatchObject({ id: "c1", name: "Backlog", category: "Backlog" });

    req.mockResolvedValueOnce({ ...sampleWorkflow, editable: false });
    await expect(editBoardColumn("proj-1", "c1", { name: "X", category: "Todo" })).rejects.toThrow(
      "You cannot edit this project workflow",
    );

    req.mockResolvedValueOnce(sampleWorkflow);
    await expect(editBoardColumn("proj-1", "missing", { name: "X", category: "Todo" })).rejects.toThrow(
      "Column not found in workflow",
    );
  });
});
