import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Issue, IssueStatus } from "../../types";
import { Avatar } from "../ui/Avatar";
import { LabelBadge } from "../ui/LabelBadge";
import { SelectBox } from "../ui/SelectBox";
import { cn, formatDate, getPriorityColor, getTypeBadge } from "../../lib/utils";
import { Calendar, GripVertical, UserRound } from "lucide-react";

interface IssueCardProps {
  issue: Issue;
  onClick?: (issue: Issue) => void;
  statuses?: IssueStatus[];
  onMove?: (issue: Issue, statusId: string) => void;
  moving?: boolean;
  isOverlay?: boolean;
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

export function IssueCard({ issue, onClick, statuses, onMove, moving, isOverlay = false }: IssueCardProps) {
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
  const typeBadge = getTypeBadge(issue.type);
  const issueSummary = <>
    <span className="block line-clamp-3 break-words text-sm font-medium leading-snug text-foreground">{issue.title}</span>
    <span className="block pt-1 font-mono text-xs text-muted-foreground">{issue.identifier}</span>
  </>;

  return (
    <div
      ref={setNodeRef}
      style={style}
      aria-hidden={isOverlay || undefined}
      className={cn(
        "relative flex flex-col gap-2.5 rounded-xl border border-border/75 bg-card p-3 shadow-[var(--shadow-sm)] transition-colors hover:border-primary/45",
        isDragging && "opacity-30 border-dashed border-primary",
        isOverlay && "rotate-2 scale-105 shadow-2xl border-primary ring-2 ring-primary/20 z-50"
      )}
    >
      <div className="flex items-start gap-1.5">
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
            className="grid size-8 shrink-0 touch-none cursor-grab place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary active:cursor-grabbing"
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
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Calendar size={13} aria-hidden="true" /> {formatDate(issue.due_date)}
        </span>
      )}

      <div className="flex flex-wrap items-center gap-1.5 border-t border-border/40 pt-2 text-xs">
        <span className={cn("rounded border px-1.5 font-medium", typeBadge.color)}>{typeBadge.label}</span>
        <div className="ml-auto flex items-center gap-1.5">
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
