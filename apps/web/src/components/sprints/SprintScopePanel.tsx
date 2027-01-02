import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BarChart3, ChevronDown, ChevronUp } from "lucide-react";
import { request } from "../../lib/api/client";
import type { Sprint } from "../../types";
import { SelectBox } from "../ui/SelectBox";
import { cn } from "../../lib/utils";

interface SprintScopeItem {
  issue_id: string;
  identifier: string;
  title: string;
  status_name: string;
  status_category: string;
  story_points: number;
  scope_status: "committed" | "added" | "removed";
  completed: boolean;
}

interface SprintScopeReport {
  sprint_id: string;
  sprint_name: string;
  sprint_status: string;
  committed_count: number;
  committed_points: number;
  added_count: number;
  added_points: number;
  removed_count: number;
  removed_points: number;
  completed_count: number;
  completed_points: number;
  incomplete_count: number;
  incomplete_points: number;
  completion_percent: number;
  scope_creep_percent: number;
  items: SprintScopeItem[];
}

export function SprintScopePanel({ sprints }: { sprints: Sprint[] }) {
  const defaultSprint =
    sprints.find((s) => s.status === "active")?.id ?? sprints[0]?.id ?? "";
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState(defaultSprint);
  const effectiveId =
    sprints.some((s) => s.id === selectedId) ? selectedId : defaultSprint;

  const report = useQuery({
    queryKey: ["sprint-scope-report", effectiveId],
    queryFn: () => request<SprintScopeReport>(`/sprints/${effectiveId}/scope-report`),
    enabled: open && Boolean(effectiveId),
  });

  if (sprints.length === 0) return null;

  return (
    <section className="mb-4 rounded-xl border border-border bg-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-semibold text-foreground hover:bg-secondary/35"
      >
        <span className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-primary" aria-hidden="true" />
          Sprint Commitment &amp; Scope-Change Report
        </span>
        {open ? (
          <ChevronUp className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        )}
      </button>

      {open && (
        <div className="space-y-4 border-t border-border p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              Compare initial sprint commitment against mid-sprint additions, removals, and completed story points.
            </p>
            <div className="w-64">
              <SelectBox
                fullWidth
                aria-label="Select sprint for scope report"
                value={effectiveId}
                onChange={(e) => setSelectedId(e.target.value)}
              >
                {sprints.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.status})
                  </option>
                ))}
              </SelectBox>
            </div>
          </div>

          {report.isPending ? (
            <p className="text-xs text-muted-foreground">Loading scope report…</p>
          ) : report.isError || !report.data ? (
            <p role="alert" className="text-xs text-destructive">
              Could not load sprint scope report.
            </p>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <div className="rounded-lg border border-border bg-secondary/20 p-3">
                  <p className="text-[11px] font-medium text-muted-foreground">Committed</p>
                  <p className="mt-0.5 text-lg font-bold tabular-nums">
                    {report.data.committed_count}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      ({report.data.committed_points} pts)
                    </span>
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-secondary/20 p-3">
                  <p className="text-[11px] font-medium text-muted-foreground">Added Mid-Sprint</p>
                  <p className="mt-0.5 text-lg font-bold tabular-nums text-amber-500">
                    +{report.data.added_count}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      ({report.data.added_points} pts)
                    </span>
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-secondary/20 p-3">
                  <p className="text-[11px] font-medium text-muted-foreground">Removed</p>
                  <p className="mt-0.5 text-lg font-bold tabular-nums text-muted-foreground">
                    -{report.data.removed_count}{" "}
                    <span className="text-xs font-normal">
                      ({report.data.removed_points} pts)
                    </span>
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-secondary/20 p-3">
                  <p className="text-[11px] font-medium text-muted-foreground">Completed</p>
                  <p className="mt-0.5 text-lg font-bold tabular-nums text-emerald-500">
                    {report.data.completed_count}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      ({report.data.completion_percent}%)
                    </span>
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-secondary/20 p-3">
                  <p className="text-[11px] font-medium text-muted-foreground">Scope Creep</p>
                  <p
                    className={cn(
                      "mt-0.5 text-lg font-bold tabular-nums",
                      report.data.scope_creep_percent > 20 ? "text-destructive" : "text-foreground",
                    )}
                  >
                    {report.data.scope_creep_percent}%
                  </p>
                </div>
              </div>

              {report.data.items.length > 0 && (
                <div className="max-h-64 overflow-y-auto rounded-lg border border-border/70 divide-y divide-border/60">
                  {report.data.items.map((item) => (
                    <div
                      key={item.issue_id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span translate="no" className="notranslate font-mono font-semibold text-primary">
                          {item.identifier}
                        </span>
                        <span className="truncate font-medium text-foreground">{item.title}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px]">
                          {item.story_points} pts
                        </span>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase",
                            item.scope_status === "added"
                              ? "bg-amber-500/15 text-amber-600 dark:text-amber-300"
                              : item.scope_status === "removed"
                                ? "bg-destructive/15 text-destructive"
                                : "bg-primary/10 text-primary",
                          )}
                        >
                          {item.scope_status}
                        </span>
                        <span className="text-muted-foreground">{item.status_name}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
