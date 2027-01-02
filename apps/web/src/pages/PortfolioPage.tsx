import { useState } from "react";
import { PlanningTools } from "../components/PlanningTools";
import { CrossProjectBoard } from "../components/portfolio/CrossProjectBoard";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  Briefcase,
  CheckCircle2,
  Download,
  FileJson,
  FolderKanban,
  Lock,
  Rocket,
  ScrollText,
  Users,
} from "lucide-react";
import { useWorkspace } from "../context/WorkspaceContext";
import { api } from "../lib/api";
import { ProjectSpinner } from "../components/ui/ProjectSpinner";
import { Button } from "../components/ui/Button";
import { cn, formatDate, formatRelativeTime } from "../lib/utils";
import { useDocumentMeta } from "../lib/useDocumentMeta";

export function PortfolioPage() {
  useDocumentMeta({
    title: "Portfolio | Kanbrix",
    description: "Cross-project executive overview, workload, upcoming releases, and audit log.",
  });

  const { currentWorkspace, projects, setCurrentProject } = useWorkspace();
  const navigate = useNavigate();
  const workspaceId = currentWorkspace?.id;
  const canExportAudit =
    Boolean(currentWorkspace) && ["Owner", "Admin"].includes(currentWorkspace!.role);

  const [activeTab, setActiveTab] = useState<"overview" | "board" | "audit">("overview");
  const [auditFilter, setAuditFilter] = useState("");

  const portfolioQuery = useQuery({
    queryKey: ["workspace-portfolio", workspaceId],
    queryFn: () => api.portfolio.get(workspaceId!),
    enabled: Boolean(workspaceId),
  });

  const auditQuery = useQuery({
    queryKey: ["workspace-activity", workspaceId],
    queryFn: () => api.workspaces.activity(workspaceId!),
    enabled: Boolean(workspaceId) && activeTab === "audit",
  });

  if (!currentWorkspace) {
    return <ProjectSpinner size="sm" message="Loading workspace…" />;
  }

  const data = portfolioQuery.data;
  const auditLogs = (auditQuery.data ?? []).filter((log) => {
    const q = auditFilter.trim().toLowerCase();
    if (!q) return true;
    return (
      log.action.toLowerCase().includes(q) ||
      log.entity_type.toLowerCase().includes(q) ||
      (log.actor_name ?? "").toLowerCase().includes(q)
    );
  });

  const openProjectBoard = (projectId: string) => {
    const found = projects.find((p) => p.id === projectId);
    if (found) setCurrentProject(found);
    navigate("/kanban");
  };

  return (
    <div className="mx-auto w-full min-w-0 max-w-[112rem] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-muted-foreground">{currentWorkspace.name}</p>
          <h1 className="page-heading flex items-center gap-2">
            <Briefcase className="h-5 w-5 text-primary" aria-hidden="true" />
            Portfolio &amp; Governance
          </h1>
        </div>
        <div className="inline-flex rounded-lg border border-border bg-card p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab("overview")}
            className={cn(
              "rounded-md px-3 py-1.5 font-semibold transition-colors",
              activeTab === "overview"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Portfolio Overview
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("board")}
            className={cn(
              "rounded-md px-3 py-1.5 font-semibold transition-colors",
              activeTab === "board"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Cross-Project Board
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("audit")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition-colors",
              activeTab === "audit"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <ScrollText className="h-3.5 w-3.5" aria-hidden="true" />
            Audit Log
          </button>
        </div>
      </div>

      {activeTab === "overview" ? (
        portfolioQuery.isPending ? (
          <ProjectSpinner size="sm" message="Loading workspace portfolio…" />
        ) : !data ? (
          <p className="text-sm text-destructive">Could not load workspace portfolio.</p>
        ) : (
          <div className="space-y-6">
            <PlanningTools key={currentWorkspace.id} workspace={currentWorkspace.id} projects={projects} admin={canExportAudit}/>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-border bg-card p-4">
                <p className="text-xs font-medium text-muted-foreground">Active Projects</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">
                  {data.total_projects}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-card p-4">
                <p className="text-xs font-medium text-muted-foreground">Open Issues</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">
                  {data.total_open}
                  <span className="ml-2 text-xs font-medium text-muted-foreground">
                    ({data.total_in_progress} in progress)
                  </span>
                </p>
              </div>
              <div className="rounded-xl border border-border bg-card p-4">
                <p className="text-xs font-medium text-muted-foreground">Completed Issues</p>
                <p className="mt-1 flex items-center gap-1.5 text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                  {data.total_done}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-card p-4">
                <p className="text-xs font-medium text-muted-foreground">Overdue Issues</p>
                <p
                  className={cn(
                    "mt-1 flex items-center gap-1.5 text-2xl font-bold tabular-nums",
                    data.total_overdue > 0 ? "text-destructive" : "text-foreground",
                  )}
                >
                  {data.total_overdue > 0 && <AlertTriangle className="h-5 w-5" aria-hidden="true" />}
                  {data.total_overdue}
                </p>
              </div>
            </div>

            <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
              <section className="space-y-3 rounded-xl border border-border bg-card p-4">
                <h2 className="flex items-center gap-2 text-sm font-bold text-foreground">
                  <FolderKanban className="h-4 w-4 text-primary" aria-hidden="true" />
                  Project Health ({data.projects.length})
                </h2>
                {data.projects.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    No active projects in this workspace.
                  </p>
                ) : (
                  <div className="divide-y divide-border/70">
                    {data.projects.map((p) => {
                      const pct =
                        p.total_issues > 0 ? Math.round((p.done_issues / p.total_issues) * 100) : 0;
                      return (
                        <div
                          key={p.project_id}
                          className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                        >
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-bold text-foreground">
                                {p.project_key}
                              </span>
                              <button
                                type="button"
                                onClick={() => openProjectBoard(p.project_id)}
                                className="truncate text-sm font-semibold text-foreground hover:text-primary hover:underline"
                              >
                                {p.name}
                              </button>
                              {p.is_private && (
                                <span className="inline-flex items-center gap-1 rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                                  <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                                  Private
                                </span>
                              )}
                              {p.overdue_issues > 0 && (
                                <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-semibold text-destructive">
                                  {p.overdue_issues} overdue
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-3">
                              <div className="h-2 flex-1 overflow-hidden rounded-full bg-secondary">
                                <div
                                  className="h-full rounded-full bg-primary transition-all"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <span className="w-10 text-right text-xs font-semibold tabular-nums text-muted-foreground">
                                {pct}%
                              </span>
                            </div>
                            <p className="text-[11px] text-muted-foreground">
                              {p.todo_issues} to do · {p.in_progress_issues} in progress ·{" "}
                              {p.done_issues} done ({p.total_issues} total)
                            </p>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openProjectBoard(p.project_id)}
                            className="gap-1"
                          >
                            Board
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <div className="space-y-6">
                <section className="space-y-3 rounded-xl border border-border bg-card p-4">
                  <h2 className="flex items-center gap-2 text-sm font-bold text-foreground">
                    <Users className="h-4 w-4 text-primary" aria-hidden="true" />
                    Team Workload (Open)
                  </h2>
                  {data.workload.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No open assignments.</p>
                  ) : (
                    <ul className="space-y-2 text-xs">
                      {data.workload.map((w) => (
                        <li
                          key={w.user_id ?? "unassigned"}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/60 px-2.5 py-2"
                        >
                          <span className="truncate font-medium text-foreground">{w.name}</span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {w.overdue_issues > 0 && (
                              <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-semibold text-destructive">
                                {w.overdue_issues} late
                              </span>
                            )}
                            <span className="rounded bg-secondary px-2 py-0.5 font-semibold tabular-nums text-foreground">
                              {w.open_issues}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="space-y-3 rounded-xl border border-border bg-card p-4">
                  <h2 className="flex items-center gap-2 text-sm font-bold text-foreground">
                    <Rocket className="h-4 w-4 text-primary" aria-hidden="true" />
                    Releases
                  </h2>
                  {data.upcoming_releases.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No releases scheduled yet.</p>
                  ) : (
                    <ul className="space-y-2 text-xs">
                      {data.upcoming_releases.map((r) => (
                        <li
                          key={r.id}
                          className="rounded-lg border border-border/60 bg-background/60 px-2.5 py-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-semibold text-foreground">
                              {r.project_key} · {r.name}
                            </span>
                            <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold capitalize text-muted-foreground">
                              {r.status}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            {r.issue_count} issue{r.issue_count === 1 ? "" : "s"}
                            {r.release_date ? ` · ${formatDate(r.release_date)}` : ""}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          </div>
        )
      ) : activeTab === "board" ? (
        <CrossProjectBoard workspaceId={currentWorkspace.id} />
      ) : (
        <section className="space-y-4 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              type="search"
              value={auditFilter}
              onChange={(e) => setAuditFilter(e.target.value)}
              placeholder="Filter by action, entity, or actor…"
              className="h-9 w-72 max-w-full rounded-md border border-border bg-background px-3 text-xs text-foreground"
            />
            {canExportAudit && (
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`/api/v1/workspaces/${workspaceId}/activity/export?format=csv${auditFilter.trim() ? `&action=${encodeURIComponent(auditFilter.trim())}` : ""}`}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-accent"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Export CSV
                </a>
                <a
                  href={`/api/v1/workspaces/${workspaceId}/activity/export?format=json${auditFilter.trim() ? `&action=${encodeURIComponent(auditFilter.trim())}` : ""}`}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-accent"
                >
                  <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
                  Export JSON
                </a>
              </div>
            )}
          </div>

          {auditQuery.isPending ? (
            <ProjectSpinner size="sm" message="Loading audit log…" />
          ) : auditLogs.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              No audit log entries match your filter.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3">When</th>
                    <th className="py-2 pr-3">Actor</th>
                    <th className="py-2 pr-3">Entity</th>
                    <th className="py-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="whitespace-nowrap py-2 pr-3 text-muted-foreground">
                        {formatRelativeTime(log.created_at)}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3 font-medium text-foreground">
                        {log.actor_name ?? "System"}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3 font-mono text-[11px] text-muted-foreground">
                        {log.entity_type}
                      </td>
                      <td className="py-2 font-medium text-foreground">{log.action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
