import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useState } from "react";
import { ClipboardList, FileDown, Plus } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useConfiguration } from "../../context/useConfiguration";
import { useWorkspace } from "../../context/WorkspaceContext";
import { api, request } from "../../lib/api";
import type { Workspace } from "../../types";
import type { Configuration } from "../../types/configuration";
import { Button } from "./Button";
import { ProjectSpinner } from "./ProjectSpinner";
import { useToast } from "./Toast";

function EmptyProjectIcon() {
  return <span aria-hidden="true" className="relative mx-auto mb-2 grid h-14 w-16 place-items-center">
    <span className="absolute inset-x-1 bottom-1 top-2 -rotate-6 rounded-lg border border-input bg-muted"/>
    <span className="relative grid h-10 w-14 place-items-center rounded-lg border border-input bg-card shadow-sm">
      <img src="/kanbrix.svg" width="24" height="24" alt=""/>
    </span>
  </span>;
}

export function canCreateProject(workspace: Workspace | null, configuration?: Configuration) {
  if (!workspace || workspace.role === "Viewer") return false;
  return workspace.role === "Owner" || !configuration?.restrictions?.[workspace.role]?.includes("create_projects");
}

export function LoadSampleProjectButton({ disabled }: { disabled?: boolean }) {
  const { currentWorkspace, refreshProjects, setCurrentProject } = useWorkspace();
  const queryClient = useContext(QueryClientContext);
  const navigate = useNavigate();
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);

  async function loadSampleProject() {
    if (!currentWorkspace || loading) return;
    setLoading(true);
    try {
      const result = await request<{ project_id: string; project_key: string; imported_count: number }>(
        `/workspaces/${currentWorkspace.id}/sync/seed-demo`,
        { method: "POST" },
      );
      await refreshProjects();
      const project = await api.projects.get(result.project_id);
      setCurrentProject(project);
      await queryClient?.invalidateQueries();
      toast(
        `Loaded full sample project (${result.project_key}) with ${result.imported_count} issues, sprints, docs, Git repo, PR #1, CI Actions & packages`,
        "success",
      );
      navigate("/kanban");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Failed to load sample project", "error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Button type="button" size="sm" variant="outline" disabled={disabled} isLoading={loading}
      onClick={() => void loadSampleProject()}>
      Load sample project
    </Button>
  );
}

const outlineLink = "inline-flex min-h-9 items-center justify-center rounded-[var(--button-radius)] border border-border bg-card px-3 text-sm font-semibold shadow-sm hover:bg-accent";
const primaryLink = "inline-flex min-h-9 items-center justify-center rounded-[var(--button-radius)] bg-primary px-3 text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary-hover";

export function ProjectEmptyState({ onCreate }: { onCreate?: () => void } = {}) {
  const { currentWorkspace, workspaceStatus, isLoading, projects, projectStatus, refreshWorkspaces, refreshProjects } = useWorkspace();
  const configuration = useConfiguration().data?.configuration;

  if (isLoading) return <ProjectSpinner message="Loading workspaces…"/>;
  if (workspaceStatus === "error" && !currentWorkspace) {
    return <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
      Could not load workspaces.{" "}
      <button type="button" className="font-medium text-primary underline" onClick={() => void refreshWorkspaces()}>Retry</button>
    </div>;
  }
  if (currentWorkspace && projectStatus === "loading") {
    return <ProjectSpinner message="Loading projects."/>;
  }
  if (currentWorkspace && projectStatus === "error") {
    return <div role="alert" className="p-4 text-sm">Could not load projects. <button type="button" className="underline" onClick={() => void refreshProjects()}>Retry</button></div>;
  }
  if (!currentWorkspace || projects.length > 0) {
    return <section className="grid min-h-48 place-content-center justify-items-center gap-2 p-5 text-center">
      <EmptyProjectIcon/>
      <h2 className="text-base font-semibold">{currentWorkspace ? "Choose a project" : "No workspace selected"}</h2>
      <p className="text-sm text-muted-foreground">
        {currentWorkspace ? "Choose a project from the sidebar or open the projects page." : "Select or create a workspace from the sidebar."}
      </p>
      {currentWorkspace && <Link to="/projects" className="py-2 text-sm font-medium text-primary underline">View projects</Link>}
    </section>;
  }

  const allowCreate = canCreateProject(currentWorkspace, configuration);
  const allowImport = currentWorkspace.role === "Owner" || currentWorkspace.role === "Admin";
  if (!allowCreate && !allowImport) {
    return <section className="grid min-h-48 place-content-center justify-items-center gap-2 p-5 text-center">
      <EmptyProjectIcon/>
      <h2 className="text-base font-semibold">No projects yet</h2>
      <p className="text-sm text-muted-foreground">Ask a workspace owner or admin to set up a project.</p>
    </section>;
  }

  return <section className="mx-auto max-w-3xl overflow-hidden rounded-xl border border-border bg-card">
    <header className="border-b border-border/75 px-4 py-5 sm:px-6">
      <h2 className="text-lg font-semibold tracking-tight">Set up your first project</h2>
      <p className="mt-1 text-sm text-muted-foreground">Choose how to start in {currentWorkspace.name}.</p>
    </header>
    <ul className="divide-y divide-border/75">
      {allowCreate && <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-4 sm:px-6">
        <Plus className="h-5 w-5 shrink-0 text-primary" aria-hidden="true"/>
        <p className="min-w-44 flex-1 text-sm text-muted-foreground">Start a board for new work.</p>
        {onCreate
          ? <Button type="button" size="sm" onClick={onCreate}>Create project</Button>
          : <Link to="/projects?new=1" className={primaryLink}>Create project</Link>}
      </li>}
      {allowImport && <>
        <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-4 sm:px-6">
          <FileDown className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true"/>
          <p className="min-w-44 flex-1 text-sm text-muted-foreground">Bring issues from an existing Jira project.</p>
          <Link to="/settings?view=integrations&panel=import&provider=jira" className={outlineLink}>Import from Jira</Link>
        </li>
        <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-4 sm:px-6">
          <ClipboardList className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true"/>
          <p className="min-w-44 flex-1 text-sm text-muted-foreground">
            Explore a full Forge+ showcase project with issues, sprints, docs, Git, PRs, CI Actions, and packages.
          </p>
          <LoadSampleProjectButton/>
        </li>
      </>}
    </ul>
  </section>;
}
