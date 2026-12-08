import { CheckCircle2, Clock, FilePlus2, CalendarClock, UserRound } from "lucide-react";
import { computeHierarchyRollups } from "../../lib/hierarchyRollup";
import type { Issue, IssueStatus } from "../../types";
import { Avatar } from "../ui/Avatar";
import { IssueTypeIcon } from "../issues/IssueTypeIcon";
import { useConfiguration } from "../../context/useConfiguration";
import { categoryBucket, categoryColorClass } from "../../lib/workflowCategories";
import { cn, formatRelativeTime } from "../../lib/utils";

interface BoardSummaryProps {
  issues: Issue[];
  statuses: IssueStatus[];
  onIssueClick: (issue: Issue) => void;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const STATUS_STROKE_COLORS: Record<string, string> = {
  Backlog: "#64748b",
  Todo: "#3b82f6",
  InProgress: "#f59e0b",
  InReview: "#a855f7",
  Done: "#10b981",
};

const PRIORITY_ORDER = ["Urgent", "High", "Medium", "Low", "Lowest"];

export function BoardSummary({ issues, statuses, onIssueClick }: BoardSummaryProps) {
  const configuration = useConfiguration().data?.configuration;
  const now = Date.now();
  const sevenDaysAgo = now - SEVEN_DAYS_MS;
  const sevenDaysAhead = now + SEVEN_DAYS_MS;

  const isDone = (issue: Issue) =>
    categoryBucket(issue.status_category, configuration) === "Done";

  const completedLast7 = issues.filter(
    (i) => isDone(i) && new Date(i.updated_at).getTime() >= sevenDaysAgo,
  ).length;
  const updatedLast7 = issues.filter(
    (i) => new Date(i.updated_at).getTime() >= sevenDaysAgo,
  ).length;
  const createdLast7 = issues.filter(
    (i) => new Date(i.created_at).getTime() >= sevenDaysAgo,
  ).length;
  const dueSoon = issues.filter((i) => {
    if (!i.due_date || isDone(i)) return false;
    const due = new Date(i.due_date).getTime();
    return due >= now - 24 * 60 * 60 * 1000 && due <= sevenDaysAhead;
  }).length;

  // Status overview
  const statusCounts = statuses.map((s) => {
    const bucket = categoryBucket(s.category, configuration);
    const count = issues.filter((i) => i.status_id === s.id).length;
    return {
      id: s.id,
      name: s.name,
      category: s.category,
      bucket,
      count,
      stroke: STATUS_STROKE_COLORS[bucket] ?? "#64748b",
      dotClass: categoryColorClass(bucket),
    };
  });
  const totalIssues = issues.length;
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  let runningOffset = 0;

  // Priority breakdown
  const priorityMap = new Map<string, number>();
  for (const p of PRIORITY_ORDER) priorityMap.set(p, 0);
  for (const issue of issues) {
    const key =
      PRIORITY_ORDER.find((p) => p.toLowerCase() === issue.priority.toLowerCase()) ??
      issue.priority;
    priorityMap.set(key, (priorityMap.get(key) ?? 0) + 1);
  }
  const priorityRows = Array.from(priorityMap.entries());
  const maxPriorityCount = Math.max(1, ...priorityRows.map(([, c]) => c));

  // Types of work
  const typeMap = new Map<string, number>();
  for (const issue of issues) {
    typeMap.set(issue.type, (typeMap.get(issue.type) ?? 0) + 1);
  }
  const typeRows = Array.from(typeMap.entries()).sort((a, b) => b[1] - a[1]);

  // Team workload
  const workloadMap = new Map<
    string,
    { id: string; name: string; avatar_url?: string | null; count: number }
  >();
  for (const issue of issues) {
    const id = issue.assignee_id ?? "__unassigned__";
    const existing = workloadMap.get(id);
    if (existing) {
      existing.count += 1;
    } else {
      workloadMap.set(id, {
        id,
        name: issue.assignee_name || "Unassigned",
        avatar_url: issue.assignee_avatar_url,
        count: 1,
      });
    }
  }
  const workloadRows = Array.from(workloadMap.values()).sort((a, b) => b.count - a.count);

  // Recent activity
  const recentIssues = [...issues]
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
    .slice(0, 6);

  const rollups = computeHierarchyRollups(issues);

  const kpis = [
    { label: "completed", sub: "in the last 7 days", value: completedLast7, icon: CheckCircle2, tone: "text-emerald-500" },
    { label: "updated", sub: "in the last 7 days", value: updatedLast7, icon: Clock, tone: "text-sky-500" },
    { label: "created", sub: "in the last 7 days", value: createdLast7, icon: FilePlus2, tone: "text-indigo-500" },
    { label: "due soon", sub: "in the next 7 days", value: dueSoon, icon: CalendarClock, tone: "text-amber-500" },
  ];

  return (
    <div className="space-y-4">
      {/* KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map(({ label, sub, value, icon: Icon, tone }) => (
          <div
            key={label}
            className="flex items-center gap-3 rounded-xl border border-border/75 bg-card p-3.5 shadow-[var(--shadow-sm)]"
          >
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-secondary/70">
              <Icon className={cn("h-5 w-5", tone)} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">
                <span className="tabular-nums">{value}</span> {label}
              </p>
              <p className="text-xs text-muted-foreground">{sub}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Status Overview + Recent Activity */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-border/75 bg-card p-4 shadow-[var(--shadow-sm)]">
          <h3 className="text-sm font-semibold text-foreground">Status overview</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Snapshot of the current status of board work items.
          </p>
          <div className="mt-4 flex flex-col items-center gap-6 sm:flex-row">
            <div className="relative h-36 w-36 shrink-0">
              <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90" aria-hidden="true">
                <circle
                  cx="70"
                  cy="70"
                  r={radius}
                  fill="none"
                  className="stroke-secondary"
                  strokeWidth="18"
                />
                {totalIssues > 0 &&
                  statusCounts
                    .filter((s) => s.count > 0)
                    .map((s) => {
                      const dash = (s.count / totalIssues) * circumference;
                      const offset = -runningOffset;
                      runningOffset += dash;
                      return (
                        <circle
                          key={s.id}
                          cx="70"
                          cy="70"
                          r={radius}
                          fill="none"
                          stroke={s.stroke}
                          strokeWidth="18"
                          strokeDasharray={`${dash} ${circumference - dash}`}
                          strokeDashoffset={offset}
                        />
                      );
                    })}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-2xl font-bold tabular-nums text-foreground">
                  {totalIssues}
                </span>
                <span className="text-[11px] text-muted-foreground">Total items</span>
              </div>
            </div>

            <ul className="min-w-0 flex-1 space-y-2 text-xs">
              {statusCounts.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-2 text-foreground">
                    <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", s.dotClass)} />
                    <span className="truncate">{s.name}</span>
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-muted-foreground">
                    {s.count}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="rounded-xl border border-border/75 bg-card p-4 shadow-[var(--shadow-sm)]">
          <h3 className="text-sm font-semibold text-foreground">Recent activity</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Latest updates across matching board items.
          </p>
          {recentIssues.length > 0 ? (
            <ul className="mt-3 divide-y divide-border/60">
              {recentIssues.map((issue) => (
                <li key={issue.id}>
                  <button
                    type="button"
                    onClick={() => onIssueClick(issue)}
                    className="flex w-full items-center justify-between gap-3 py-2 text-left text-xs transition-colors hover:text-primary"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <IssueTypeIcon type={issue.type} className="h-3.5 w-3.5" />
                      <span className="shrink-0 font-mono text-muted-foreground">
                        {issue.identifier}
                      </span>
                      <span className="truncate font-medium text-foreground">
                        {issue.title}
                      </span>
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {formatRelativeTime(issue.updated_at)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-6 flex flex-col items-center justify-center py-6 text-center text-xs text-muted-foreground">
              <p className="font-medium text-foreground">No activity yet</p>
              <p className="mt-1">Create or update work items to see recent board activity.</p>
            </div>
          )}
        </section>
      </div>

      {/* Priority Breakdown + Types of Work */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-border/75 bg-card p-4 shadow-[var(--shadow-sm)]">
          <h3 className="text-sm font-semibold text-foreground">Priority breakdown</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Distribution of work items by priority.
          </p>
          <div className="mt-5 grid grid-cols-5 items-end gap-3 pt-2" style={{ height: 150 }}>
            {priorityRows.map(([priority, count]) => {
              const heightPct = Math.round((count / maxPriorityCount) * 100);
              return (
                <div key={priority} className="flex h-full flex-col items-center justify-end gap-1.5">
                  <span className="text-[11px] font-semibold tabular-nums text-muted-foreground">
                    {count}
                  </span>
                  <div className="flex w-full flex-1 items-end justify-center">
                    <div
                      className="w-8 rounded-t-md bg-slate-400/80 dark:bg-slate-500/80 transition-all"
                      style={{ height: `${Math.max(count > 0 ? 8 : 2, heightPct)}%` }}
                    />
                  </div>
                  <span className="truncate text-[11px] text-muted-foreground">{priority}</span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="rounded-xl border border-border/75 bg-card p-4 shadow-[var(--shadow-sm)]">
          <h3 className="text-sm font-semibold text-foreground">Types of work</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Breakdown of work items by type.
          </p>
          {typeRows.length > 0 ? (
            <div className="mt-4 space-y-3">
              {typeRows.map(([type, count]) => {
                const pct = totalIssues > 0 ? Math.round((count / totalIssues) * 100) : 0;
                return (
                  <div key={type} className="grid grid-cols-[7rem_minmax(0,1fr)_3rem] items-center gap-3 text-xs">
                    <span className="inline-flex items-center gap-2 truncate font-medium text-foreground">
                      <IssueTypeIcon type={type} />
                      <span className="truncate">{type}</span>
                    </span>
                    <div className="h-5 overflow-hidden rounded bg-secondary">
                      <div
                        className="flex h-full items-center bg-slate-500/85 px-1.5 text-[11px] font-semibold text-white"
                        style={{ width: `${Math.max(pct, 6)}%` }}
                      >
                        {pct >= 15 ? `${pct}%` : ""}
                      </div>
                    </div>
                    <span className="text-right font-mono tabular-nums text-muted-foreground">
                      {count}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="mt-6 text-center text-xs text-muted-foreground">No items to summarize.</p>
          )}
        </section>
      </div>

      {/* Team Workload */}
      <section className="rounded-xl border border-border/75 bg-card p-4 shadow-[var(--shadow-sm)]">
        <h3 className="text-sm font-semibold text-foreground">Team workload</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Work distribution across assignees on the board.
        </p>
        {workloadRows.length > 0 ? (
          <div className="mt-4 space-y-3">
            {workloadRows.map((member) => {
              const pct = totalIssues > 0 ? Math.round((member.count / totalIssues) * 100) : 0;
              return (
                <div
                  key={member.id}
                  className="grid grid-cols-[11rem_minmax(0,1fr)_3.5rem] items-center gap-3 text-xs"
                >
                  <span className="inline-flex min-w-0 items-center gap-2 font-medium text-foreground">
                    {member.id === "__unassigned__" ? (
                      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground">
                        <UserRound className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    ) : (
                      <Avatar name={member.name} src={member.avatar_url} size="sm" className="h-6 w-6" />
                    )}
                    <span className="truncate">{member.name}</span>
                  </span>
                  <div className="h-5 overflow-hidden rounded bg-secondary">
                    <div
                      className="flex h-full items-center bg-slate-500/85 px-1.5 text-[11px] font-semibold text-white"
                      style={{ width: `${Math.max(pct, 6)}%` }}
                    >
                      {pct >= 12 ? `${pct}%` : ""}
                    </div>
                  </div>
                  <span className="text-right font-mono tabular-nums text-muted-foreground">
                    {member.count}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-6 text-center text-xs text-muted-foreground">No assigned items yet.</p>
        )}
      </section>

      {rollups.length > 0 && (
        <section className="rounded-xl border border-border/75 bg-card p-4 shadow-[var(--shadow-sm)]">
          <h3 className="text-sm font-semibold text-foreground">Epic &amp; parent progress</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Rolled-up child issue completion and story points.
          </p>
          <div className="mt-4 space-y-2.5">
            {rollups.map(({ parent, doneChildren, totalChildren, percentDone, donePoints, totalPoints }) => (
              <button
                key={parent.id}
                type="button"
                onClick={() => onIssueClick(parent)}
                className="block w-full rounded-lg border border-border/60 bg-background/60 p-3 text-left transition-colors hover:border-primary/40 hover:bg-accent/40"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex min-w-0 items-center gap-2 font-medium text-foreground">
                    <span className="font-mono text-primary">{parent.identifier}</span>
                    <span className="truncate">{parent.title}</span>
                  </span>
                  <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                    {doneChildren}/{totalChildren} done ({percentDone}%)
                    {totalPoints > 0 ? ` · ${donePoints}/${totalPoints} pts` : ""}
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-secondary">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all"
                    style={{ width: `${percentDone}%` }}
                  />
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
