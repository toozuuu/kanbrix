import { useCallback, useState } from "react";
import type { Issue, IssuePriority, IssueStatus } from "../../types";
import { cn, formatDate, getPriorityColor } from "../../lib/utils";
import { formatSlaBadge, IssueStatusSelect, type SlaBadgeInfo } from "./IssueCard";
import { Avatar } from "../ui/Avatar";

const PRIORITIES: readonly IssuePriority[] = ["Lowest", "Low", "Medium", "High", "Urgent"];

interface IssueListProps {
  issues: Issue[];
  statuses: IssueStatus[];
  movingIssueIds: ReadonlySet<string>;
  onIssueClick: (issue: Issue) => void;
  onMoveIssue?: (issue: Issue, statusId: string) => void;
  onQuickUpdate?: (issue: Issue, patch: { priority?: IssuePriority; due_date?: string | null }) => void;
  slaByIssueId?: ReadonlyMap<string, SlaBadgeInfo>;
  virtualizeThreshold?: number;
}

const DEFAULT_VIRTUALIZE_THRESHOLD = 40;
const ESTIMATED_ROW_HEIGHT = 68;
const VIEWPORT_HEIGHT = 560;
const OVERSCAN = 6;

interface StatusListSectionProps {
  status: IssueStatus;
  statusIssues: Issue[];
  statuses: IssueStatus[];
  movingIssueIds: ReadonlySet<string>;
  onIssueClick: (issue: Issue) => void;
  onMoveIssue?: (issue: Issue, statusId: string) => void;
  onQuickUpdate?: (issue: Issue, patch: { priority?: IssuePriority; due_date?: string | null }) => void;
  slaByIssueId?: ReadonlyMap<string, SlaBadgeInfo>;
  virtualizeThreshold: number;
}

function IssueRow({
  issue,
  statuses,
  moving,
  onIssueClick,
  onMoveIssue,
  onQuickUpdate,
  sla,
}: {
  issue: Issue;
  statuses: IssueStatus[];
  moving: boolean;
  onIssueClick: (issue: Issue) => void;
  onMoveIssue?: (issue: Issue, statusId: string) => void;
  onQuickUpdate?: (issue: Issue, patch: { priority?: IssuePriority; due_date?: string | null }) => void;
  sla?: SlaBadgeInfo;
}) {
  return (
    <li className="grid min-w-0 gap-2 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-3">
      <button
        type="button"
        onClick={() => onIssueClick(issue)}
        className="min-h-10 min-w-0 rounded text-left hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <span className="block break-words text-sm font-semibold leading-snug">{issue.title}</span>
        <span className="mt-1 block font-mono text-xs text-muted-foreground">{issue.identifier}</span>
      </button>
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs sm:justify-end">
        {sla && (() => {
          const badge = formatSlaBadge(sla);
          return (
            <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums", badge.className)}>
              {badge.label}
            </span>
          );
        })()}
        {onQuickUpdate ? (
          <select
            aria-label={`Priority for ${issue.identifier}`}
            value={issue.priority}
            disabled={moving}
            onChange={(e) => onQuickUpdate(issue, { priority: e.target.value as IssuePriority })}
            className={cn(
              "h-7 cursor-pointer rounded border px-1.5 py-0.5 text-xs font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
              getPriorityColor(issue.priority),
            )}
          >
            {PRIORITIES.map((p) => (
              <option key={p} value={p} className="bg-card text-foreground">
                {p}
              </option>
            ))}
          </select>
        ) : (
          <span className={cn("rounded border px-1.5 py-0.5 font-medium", getPriorityColor(issue.priority))}>{issue.priority}</span>
        )}
        <span className="inline-flex max-w-full items-center gap-1.5 truncate text-muted-foreground">
          {issue.assignee_name ? (
            <Avatar name={issue.assignee_name} src={issue.assignee_avatar_url} size="xs" className="h-4 w-4 text-[8px]" />
          ) : null}
          {issue.assignee_name ?? "Unassigned"}
        </span>
        {onQuickUpdate ? (
          <input
            type="date"
            aria-label={`Due date for ${issue.identifier}`}
            value={issue.due_date ? issue.due_date.slice(0, 10) : ""}
            disabled={moving}
            onChange={(e) =>
              onQuickUpdate(issue, {
                due_date: e.target.value ? `${e.target.value}T00:00:00Z` : null,
              })
            }
            className="h-7 rounded border border-border bg-background px-1.5 text-[11px] text-muted-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          />
        ) : (
          issue.due_date && <time dateTime={issue.due_date} className="text-muted-foreground">{formatDate(issue.due_date)}</time>
        )}
        {onMoveIssue && (
          <div className="ml-auto max-w-full sm:ml-0">
            <IssueStatusSelect issue={issue} statuses={statuses} moving={moving} onMove={onMoveIssue} />
          </div>
        )}
      </div>
    </li>
  );
}

function StatusListSection({
  status,
  statusIssues,
  statuses,
  movingIssueIds,
  onIssueClick,
  onMoveIssue,
  onQuickUpdate,
  slaByIssueId,
  virtualizeThreshold,
}: StatusListSectionProps) {
  const [scrollTop, setScrollTop] = useState(0);
  const shouldVirtualize = statusIssues.length > virtualizeThreshold;

  const handleScroll = useCallback((event: React.UIEvent<HTMLDivElement>) => {
    setScrollTop(event.currentTarget.scrollTop);
  }, []);

  if (!shouldVirtualize) {
    return (
      <section aria-label={status.name} className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border bg-secondary/40 px-3 py-2.5">
          <h2 className="text-sm font-semibold">{status.name}</h2>
          <span className="text-xs text-muted-foreground tabular-nums">{statusIssues.length}</span>
        </div>
        <ul className="divide-y divide-border/80">
          {statusIssues.map(issue => (
            <IssueRow
              key={issue.id}
              issue={issue}
              statuses={statuses}
              moving={movingIssueIds.has(issue.id)}
              onIssueClick={onIssueClick}
              onMoveIssue={onMoveIssue}
              onQuickUpdate={onQuickUpdate}
              sla={slaByIssueId?.get(issue.id)}
            />
          ))}
        </ul>
      </section>
    );
  }

  const startIndex = Math.max(0, Math.floor(scrollTop / ESTIMATED_ROW_HEIGHT) - OVERSCAN);
  const visibleCount = Math.ceil(VIEWPORT_HEIGHT / ESTIMATED_ROW_HEIGHT) + OVERSCAN * 2;
  const endIndex = Math.min(statusIssues.length, startIndex + visibleCount);
  const visibleIssues = statusIssues.slice(startIndex, endIndex);
  const paddingTop = startIndex * ESTIMATED_ROW_HEIGHT;
  const paddingBottom = Math.max(0, (statusIssues.length - endIndex) * ESTIMATED_ROW_HEIGHT);

  return (
    <section aria-label={status.name} className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border bg-secondary/40 px-3 py-2.5">
        <h2 className="text-sm font-semibold">{status.name}</h2>
        <span className="text-xs text-muted-foreground tabular-nums">{statusIssues.length}</span>
      </div>
      <div
        data-virtualized="true"
        onScroll={handleScroll}
        className="overflow-y-auto"
        style={{ maxHeight: VIEWPORT_HEIGHT }}
      >
        <ul
          className="divide-y divide-border/80"
          style={{ paddingTop, paddingBottom }}
        >
          {visibleIssues.map(issue => (
            <IssueRow
              key={issue.id}
              issue={issue}
              statuses={statuses}
              moving={movingIssueIds.has(issue.id)}
              onIssueClick={onIssueClick}
              onMoveIssue={onMoveIssue}
              onQuickUpdate={onQuickUpdate}
              sla={slaByIssueId?.get(issue.id)}
            />
          ))}
        </ul>
      </div>
    </section>
  );
}

export function IssueList({
  issues,
  statuses,
  movingIssueIds,
  onIssueClick,
  onMoveIssue,
  onQuickUpdate,
  slaByIssueId,
  virtualizeThreshold = DEFAULT_VIRTUALIZE_THRESHOLD,
}: IssueListProps) {
  const byStatus = new Map<string, Issue[]>();
  for (const issue of issues) {
    const column = byStatus.get(issue.status_id);
    if (column) column.push(issue);
    else byStatus.set(issue.status_id, [issue]);
  }

  return (
    <div className="space-y-4">
      {statuses.map(status => {
        const statusIssues = byStatus.get(status.id);
        if (!statusIssues?.length) return null;
        return (
          <StatusListSection
            key={status.id}
            status={status}
            statusIssues={statusIssues}
            statuses={statuses}
            movingIssueIds={movingIssueIds}
            onIssueClick={onIssueClick}
            onMoveIssue={onMoveIssue}
            onQuickUpdate={onQuickUpdate}
            slaByIssueId={slaByIssueId}
            virtualizeThreshold={virtualizeThreshold}
          />
        );
      })}
    </div>
  );
}
