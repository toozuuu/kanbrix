import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Issue, IssueStatus } from "../../types";
import { Avatar } from "../ui/Avatar";
import { LabelBadge } from "../ui/LabelBadge";
import { SelectBox } from "../ui/SelectBox";
import { cn, formatDate, getPriorityColor } from "../../lib/utils";
import { IssueTypeBadge } from "../issues/IssueTypeIcon";
import { Calendar, GripVertical, ListChecks, UserRound } from "lucide-react";

interface IssueCardProps {
  issue: Issue;
  onClick?: (issue: Issue) => void;
  statuses?: IssueStatus[];
  onMove?: (issue: Issue, statusId: string) => void;
  moving?: boolean;
  isOverlay?: boolean;
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (issueId: string) => void;
}

export function IssueStatusSelect({ issue, statuses, onMove, moving, compact = false }: {
  issue: Issue;
  statuses: IssueStatus[];
  onMove: (issue: Issue, statusId: string) => void;
  moving?: boolean;
  compact?: boolean;
}) {
  return (
    <SelectBox
      aria-label={`Move ${issue.identifier} to status`}
      value={compact || moving ? "" : issue.status_id}
      unavailableLabel={issue.status_name}
      disabled={moving || statuses.length < 2}
      onChange={event => onMove(issue, event.target.value)}
      className="max-w-full"
    >
      <option value="" disabled>{moving ? "Moving…" : "Move…"}</option>
      {statuses.map(status => <option key={status.id} value={status.id} disabled={compact && status.id === issue.status_id}>{status.name}</option>)}
    </SelectBox>
  );
}

export function IssueCard({
  issue,
  onClick,
  statuses,
  onMove,
  moving,
  isOverlay = false,
  selectable = false,
  selected = false,
  onToggleSelect,
}: IssueCardProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: issue.id,
    data: { issue },
    disabled: isOverlay || !onMove || moving,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const priorityStyle = getPriorityColor(issue.priority);
  const priorityAccent = (() => {
    switch (issue.priority.toLowerCase()) {
      case "urgent":
        return "border-l-[3px] border-l-destructive";
      case "high":
        return "border-l-[3px] border-l-warning";
      case "medium":
        return "border-l-[3px] border-l-primary/65";
      case "low":
      case "lowest":
        return "border-l-[3px] border-l-muted-foreground/30";
      default:
        return "";
    }
  })();

  const dueState = (() => {
    if (!issue.due_date || issue.status_category === "Done") return "normal" as const;
    const due = new Date(issue.due_date);
    if (Number.isNaN(due.getTime())) return "normal" as const;
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const dueDay = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime();
    if (dueDay < todayStart) return "overdue" as const;
    if (dueDay === todayStart) return "today" as const;
    return "normal" as const;
  })();

  const issueSummary = <>
    <span className="board-card-key block">{issue.identifier}</span>
    <span className="board-card-title mt-1 line-clamp-3 break-words text-foreground">{issue.title}</span>
  </>;

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-issue-card
      aria-hidden={isOverlay || undefined}
      className={cn(
        "board-card group relative flex flex-col gap-2 p-3",
        priorityAccent,
        selected && "border-primary ring-2 ring-primary/30 bg-primary/[0.03]",
        isDragging && "opacity-30 border-dashed border-primary",
        isOverlay && "rotate-2 scale-105 shadow-2xl border-primary ring-2 ring-primary/20 z-50"
      )}
    >
      <div className="flex items-start gap-1.5">
        {selectable && !isOverlay && onToggleSelect && (
          <input
            type="checkbox"
            aria-label={`Select ${issue.identifier}`}
            checked={selected}
            onChange={() => onToggleSelect(issue.id)}
            onClick={(e) => e.stopPropagation()}
            className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-primary"
          />
        )}
        {onClick && !isOverlay ? (
          <button
            type="button"
            onClick={() => onClick(issue)}
            className="min-h-10 min-w-0 flex-1 rounded text-left hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {issueSummary}
          </button>
        ) : <div className="min-w-0 flex-1">{issueSummary}</div>}
        {onMove && !isOverlay && (
          <button
            type="button"
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            aria-label={`Drag issue ${issue.identifier}`}
            disabled={moving}
            className="grid size-8 shrink-0 touch-none cursor-grab place-items-center rounded-md text-muted-foreground opacity-40 transition-opacity hover:bg-muted hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary active:cursor-grabbing"
          >
            <GripVertical size={16} aria-hidden="true" />
          </button>
        )}
      </div>

      {!!issue.labels?.length && (
        <div className="flex flex-wrap items-center gap-1">
          {issue.labels.slice(0, 3).map(label => (
            <LabelBadge key={label.id} label={label} className="max-w-full truncate text-xs" />
          ))}
          {issue.labels.length > 3 && (
            <span className="text-xs text-muted-foreground">+{issue.labels.length - 3}</span>
          )}
        </div>
      )}

      {issue.due_date && (
        <span
          className={cn(
            "inline-flex w-fit items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium",
            dueState === "overdue"
              ? "bg-destructive/12 text-destructive ring-1 ring-destructive/25"
              : dueState === "today"
                ? "bg-warning/15 text-warning ring-1 ring-warning/25"
                : "text-muted-foreground px-0 py-0 font-normal",
          )}
          title={dueState === "overdue" ? "Overdue" : dueState === "today" ? "Due today" : undefined}
        >
          <Calendar size={12} aria-hidden="true" />
          {formatDate(issue.due_date)}
          {dueState === "overdue" ? " · Overdue" : dueState === "today" ? " · Today" : ""}
        </span>
      )}

      <div className="flex flex-wrap items-center gap-1.5 border-t border-border/40 pt-2 text-xs">
        <IssueTypeBadge type={issue.type} className="py-0" />
        <div className="ml-auto flex items-center gap-1.5">
          {(issue.subtask_count ?? 0) > 0 && (
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-medium",
                (issue.subtask_done_count ?? 0) === issue.subtask_count
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-muted-foreground",
              )}
              title={`Subtasks: ${issue.subtask_done_count ?? 0} of ${issue.subtask_count} done`}
            >
              <ListChecks size={12} aria-hidden="true" />
              {issue.subtask_done_count ?? 0}/{issue.subtask_count}
            </span>
          )}
          {issue.story_points != null && (
            <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground" title="Story points">
              {issue.story_points} pts
            </span>
          )}
          <span className={cn("rounded border px-1.5 font-medium", priorityStyle)}>{issue.priority}</span>
          {issue.assignee_name ? (
            <Avatar name={issue.assignee_name} src={issue.assignee_avatar_url} size="sm" className="h-5 w-5 text-xs" />
          ) : (
            <span className="grid h-5 w-5 place-items-center rounded-full bg-secondary text-muted-foreground" title="Unassigned">
              <UserRound size={12} aria-label="Unassigned" />
            </span>
          )}
        </div>
      </div>
      {onMove && statuses && !isOverlay && <IssueStatusSelect issue={issue} statuses={statuses} onMove={onMove} moving={moving} compact />}
    </div>
  );
}
