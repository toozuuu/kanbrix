import { Issue, IssueStatus } from "../../types";
import { cn, formatDate, getPriorityColor } from "../../lib/utils";
import { IssueStatusSelect } from "./IssueCard";
import { Avatar } from "../ui/Avatar";

interface IssueListProps {
  issues: Issue[];
  statuses: IssueStatus[];
  movingIssueIds: ReadonlySet<string>;
  onIssueClick: (issue: Issue) => void;
  onMoveIssue?: (issue: Issue, statusId: string) => void;
}

export function IssueList({ issues, statuses, movingIssueIds, onIssueClick, onMoveIssue }: IssueListProps) {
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
          <section key={status.id} aria-label={status.name} className="overflow-hidden rounded-xl border border-border bg-card">
            <h2 className="border-b border-border bg-secondary/40 px-3 py-2.5 text-sm font-semibold">{status.name}</h2>
            <ul className="divide-y divide-border/80">
              {statusIssues.map(issue => (
                <li key={issue.id} className="grid min-w-0 gap-2 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-3">
                  <button
                    type="button"
                    onClick={() => onIssueClick(issue)}
                    className="min-h-10 min-w-0 rounded text-left hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  >
                    <span className="block break-words text-sm font-semibold leading-snug">{issue.title}</span>
                    <span className="mt-1 block font-mono text-xs text-muted-foreground">{issue.identifier}</span>
                  </button>
                  <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs sm:justify-end">
                    <span className={cn("rounded border px-1.5 py-0.5 font-medium", getPriorityColor(issue.priority))}>{issue.priority}</span>
                    <span className="inline-flex max-w-full items-center gap-1.5 truncate text-muted-foreground">
                      {issue.assignee_name ? (
                        <Avatar name={issue.assignee_name} src={issue.assignee_avatar_url} size="xs" className="h-4 w-4 text-[10px]" />
                      ) : null}
                      {issue.assignee_name ?? "Unassigned"}
                    </span>
                    {issue.due_date && <time dateTime={issue.due_date} className="text-muted-foreground">{formatDate(issue.due_date)}</time>}
                    {onMoveIssue && (
                      <div className="ml-auto max-w-full sm:ml-0">
                        <IssueStatusSelect issue={issue} statuses={statuses} moving={movingIssueIds.has(issue.id)} onMove={onMoveIssue} />
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
