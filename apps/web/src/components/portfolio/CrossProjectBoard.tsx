import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Columns3, Search } from "lucide-react";
import { request } from "../../lib/api/client";
import { issuePath } from "../../lib/issueLinks";
import { SelectBox } from "../ui/SelectBox";
import { ProjectSpinner } from "../ui/ProjectSpinner";
import { cn, formatDate } from "../../lib/utils";

interface CrossProjectIssue {
  id: string;
  project_id: string;
  project_key: string;
  project_name: string;
  identifier: string;
  title: string;
  type: string;
  priority: string;
  status_id: string;
  status_name: string;
  status_category: string;
  assignee_name?: string | null;
  story_points?: number | null;
  due_date?: string | null;
  updated_at: string;
}

function bucketFor(category: string): "todo" | "in_progress" | "done" {
  const lower = category.toLowerCase();
  if (lower.includes("done") || lower.includes("complete")) return "done";
  if (lower.includes("progress") || lower.includes("review") || lower.includes("active")) {
    return "in_progress";
  }
  return "todo";
}

export function CrossProjectBoard({ workspaceId }: { workspaceId: string }) {
  const [projectFilter, setProjectFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [search, setSearch] = useState("");

  const query = useQuery({
    queryKey: ["cross-project-board", workspaceId],
    queryFn: () => request<CrossProjectIssue[]>(`/workspaces/${workspaceId}/portfolio/board`),
    enabled: Boolean(workspaceId),
  });

  const issues = query.data ?? [];

  const projectOptions = useMemo(() => {
    const map = new Map<string, { key: string; name: string }>();
    for (const item of issues) {
      if (!map.has(item.project_id)) {
        map.set(item.project_id, { key: item.project_key, name: item.project_name });
      }
    }
    return Array.from(map.entries()).map(([id, info]) => ({ id, ...info }));
  }, [issues]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return issues.filter((item) => {
      if (projectFilter !== "all" && item.project_id !== projectFilter) return false;
      if (priorityFilter !== "all" && item.priority.toLowerCase() !== priorityFilter) return false;
      if (q) {
        const match =
          item.title.toLowerCase().includes(q) ||
          item.identifier.toLowerCase().includes(q) ||
          item.project_name.toLowerCase().includes(q) ||
          (item.assignee_name ?? "").toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [issues, projectFilter, priorityFilter, search]);

  const columns = useMemo(
    () => [
      {
        id: "todo",
        label: "Backlog & To Do",
        dot: "bg-slate-400",
        items: filtered.filter((i) => bucketFor(i.status_category) === "todo"),
      },
      {
        id: "in_progress",
        label: "In Progress & Review",
        dot: "bg-primary",
        items: filtered.filter((i) => bucketFor(i.status_category) === "in_progress"),
      },
      {
        id: "done",
        label: "Done",
        dot: "bg-emerald-500",
        items: filtered.filter((i) => bucketFor(i.status_category) === "done"),
      },
    ],
    [filtered],
  );

  if (query.isPending) {
    return <ProjectSpinner size="sm" message="Loading cross-project board…" />;
  }
  if (query.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load cross-project board.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Columns3 className="h-4 w-4 text-primary" aria-hidden="true" />
          Cross-Project Unified Board ({filtered.length} issues)
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="text"
              aria-label="Filter cross-project board"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search across projects…"
              className="h-8 rounded-lg border border-border bg-background pl-8 pr-3 text-xs"
            />
          </div>
          <SelectBox
            aria-label="Filter by project"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
          >
            <option value="all">All projects ({projectOptions.length})</option>
            {projectOptions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.key} · {p.name}
              </option>
            ))}
          </SelectBox>
          <SelectBox
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
          >
            <option value="all">All priorities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </SelectBox>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {columns.map((col) => (
          <section
            key={col.id}
            aria-label={col.label}
            className="flex flex-col rounded-xl border border-border bg-card/70 p-3"
          >
            <header className="mb-3 flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                <span className={cn("h-2 w-2 rounded-full", col.dot)} aria-hidden="true" />
                {col.label}
              </div>
              <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-[11px] font-semibold">
                {col.items.length}
              </span>
            </header>

            <div className="space-y-2.5 max-h-[65vh] overflow-y-auto pr-0.5">
              {col.items.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">No matching issues.</p>
              ) : (
                col.items.map((issue) => (
                  <Link
                    key={issue.id}
                    to={issuePath(issue.id)}
                    className="block rounded-lg border border-border bg-card p-3 transition-colors hover:border-primary/50"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span translate="no" className="notranslate font-mono font-bold text-primary">
                        {issue.identifier}
                      </span>
                      <span className="truncate rounded bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {issue.project_name}
                      </span>
                    </div>
                    <p className="mt-1.5 text-sm font-medium leading-snug text-foreground">
                      {issue.title}
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-secondary px-1.5 py-0.5 capitalize">
                          {issue.priority}
                        </span>
                        <span className="rounded bg-secondary px-1.5 py-0.5">
                          {issue.status_name}
                        </span>
                        {issue.story_points != null && (
                          <span className="font-mono">{issue.story_points} pts</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {issue.due_date && <span>Due {formatDate(issue.due_date)}</span>}
                        {issue.assignee_name && (
                          <span className="font-medium text-foreground">{issue.assignee_name}</span>
                        )}
                      </div>
                    </div>
                  </Link>
                ))
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
