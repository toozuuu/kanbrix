import { request } from "./api";
import type { Column, Workflow } from "../context/useWorkflow";

export async function loadProjectWorkflow(projectId: string): Promise<Workflow> {
  return request<Workflow>(`/projects/${projectId}/workflow`);
}

export async function publishProjectWorkflow(
  projectId: string,
  workflow: Workflow,
  columns: Column[],
): Promise<void> {
  await request(`/projects/${projectId}/workflow`, {
    method: "PUT",
    body: JSON.stringify({
      revision: workflow.revision,
      columns: columns.map(({ id, name, category, wip_limit }) => ({
        id,
        name,
        category,
        wip_limit,
      })),
      transitions: workflow.transitions,
      sprints: workflow.sprints,
      delegates: workflow.delegates,
      form: workflow.form,
      replacements: {},
    }),
  });
}

export async function editBoardColumn(
  projectId: string,
  statusId: string,
  patch: { name: string; category: string },
): Promise<void> {
  const workflow = await loadProjectWorkflow(projectId);
  if (!workflow.editable) {
    throw new Error("You cannot edit this project workflow");
  }
  if (!workflow.columns.some(column => column.id === statusId)) {
    throw new Error("Column not found in workflow");
  }
  const columns = workflow.columns.map(column =>
    column.id === statusId
      ? { ...column, name: patch.name, category: patch.category }
      : column,
  );
  await publishProjectWorkflow(projectId, workflow, columns);
}
