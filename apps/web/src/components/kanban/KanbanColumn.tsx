import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useLayoutEffect, useRef, useState } from "react";
import { Issue, IssueStatus } from "../../types";
import { IssueCard } from "./IssueCard";
import { InlineIssueCreate } from "./InlineIssueCreate";
import { cn } from "../../lib/utils";
import { Plus, Pencil } from "lucide-react";
import { useConfiguration } from "../../context/useConfiguration";
import {
  categoryBucket,
  categoryColorClass,
  workflowCategories,
} from "../../lib/workflowCategories";
import { Button } from "../ui/Button";
import { SelectBox } from "../ui/SelectBox";
import { control } from "../CustomFields";

interface KanbanColumnProps {
  status: IssueStatus;
  issues: Issue[];
  loadMore?: () => void;
  loadingMore?: boolean;
  statuses: IssueStatus[];
  movingIssueIds?: ReadonlySet<string>;
  onMoveIssue?: (issue: Issue, statusId: string) => void;
  onIssueClick: (issue: Issue) => void;
  onAddIssueToStatus?: (statusId: string) => void;
  onIssueCreated: () => void;
  dragging: boolean;
  groupBy?: "assignee" | "priority";
  onEditColumn?: (statusId: string, patch: { name: string; category: string }) => Promise<void>;
  columnBusy?: boolean;
}

const ticketsBeforeScrolling = 20;

export function KanbanColumn({
  status,
  issues, loadMore, loadingMore, statuses, movingIssueIds, onMoveIssue,
  onIssueClick,
  onAddIssueToStatus,
  onIssueCreated,
  dragging,
  groupBy,
  onEditColumn,
  columnBusy,
}: KanbanColumnProps) {
  const configuration = useConfiguration().data?.configuration;
  const { setNodeRef, isOver } = useDroppable({
    id: status.id,
    data: { status },
    disabled: !onMoveIssue,
  });
  const cardList = useRef<HTMLDivElement>(null);
  const [scrollHeight, setScrollHeight] = useState<number>();
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState(status.name);
  const [editCategory, setEditCategory] = useState(status.category);
  const needsScroll = issues.length > ticketsBeforeScrolling;

  useLayoutEffect(() => {
    const list = cardList.current;
    if (!needsScroll || !list) return;

    const visibleCards = Array.from(list.children).slice(0, ticketsBeforeScrolling);
    const lastCard = visibleCards.at(-1);
    if (!(lastCard instanceof HTMLElement)) return;

    const measure = () => {
      const bottomPadding = parseFloat(getComputedStyle(list).paddingBottom);
      setScrollHeight(Math.ceil(lastCard.offsetTop + lastCard.offsetHeight + bottomPadding));
    };
    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(list);
    visibleCards.forEach(card => observer.observe(card));
    return () => observer.disconnect();
  }, [issues, needsScroll]);

  const getStatusColor = (category: string) =>
    categoryColorClass(categoryBucket(category, configuration));

  const wipLimit = status.wip_limit ?? null;
  const overWip = wipLimit !== null && wipLimit > 0 && issues.length > wipLimit;

  return (
    <section data-drop-active={isOver || undefined} ref={setNodeRef} aria-label={status.name} className={cn(
      "motion-board-column cursor-default flex w-[min(17rem,78vw)] shrink-0 flex-col rounded-[var(--card-radius)] border border-border/75 bg-secondary/45 shadow-[var(--shadow-sm)] transition-colors",
      overWip && "border-amber-500/70 bg-amber-500/[0.04]",
      isOver && "border-primary/50 bg-primary/5 ring-2 ring-primary/15",
    )}>
      <div className="flex shrink-0 items-center justify-between gap-1 border-b border-border/50 px-3.5 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className={cn("h-2.5 w-2.5 rounded-full shrink-0", getStatusColor(status.category))} />
          <h3 className="truncate text-sm font-semibold text-foreground">
            {status.name}
          </h3>
          <span
            className={cn(
              "flex h-5 items-center justify-center rounded-full px-2 text-xs font-semibold tabular-nums",
              overWip
                ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                : "bg-muted text-muted-foreground",
            )}
            title={overWip ? `WIP limit (${wipLimit}) exceeded` : undefined}
          >
            {issues.length}{loadMore ? "+" : ""}{wipLimit ? ` / ${wipLimit}` : ""}
          </span>
        </div>
        {onEditColumn ? (
          <button
            type="button"
            className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label={`Edit column ${status.name}`}
            title="Edit column"
            disabled={columnBusy}
            onClick={() => {
              setEditName(status.name);
              setEditCategory(status.category);
              setEditing(open => !open);
            }}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {editing && onEditColumn ? (
        <form
          className="space-y-2 border-b border-border/50 px-3 py-2"
          onSubmit={event => {
            event.preventDefault();
            const name = editName.trim();
            if (!name) return;
            void onEditColumn(status.id, { name, category: editCategory }).then(() => {
              setEditing(false);
            });
          }}
        >
          <label className="block text-xs">
            Column name
            <input
              className={control}
              value={editName}
              onChange={event => setEditName(event.target.value)}
              maxLength={64}
              required
            />
          </label>
          <label className="block text-xs">
            Category
            <SelectBox
              fullWidth
              value={editCategory}
              onChange={event => setEditCategory(event.target.value)}
            >
              {workflowCategories(configuration).map(item => (
                <option key={item.name} value={item.name}>
                  {item.name}
                </option>
              ))}
            </SelectBox>
          </label>
          <div className="flex justify-end gap-1">
            <Button type="button" size="sm" variant="outline" disabled={columnBusy} onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" isLoading={columnBusy}>
              Save
            </Button>
          </div>
        </form>
      ) : null}

      <div
        className={cn("min-h-3", needsScroll && "overflow-y-auto")}
        style={needsScroll ? { maxHeight: scrollHeight } : undefined}
      >
        <div ref={cardList} className={cn("relative space-y-2 px-2 pb-1", onAddIssueToStatus && issues.length ? "pt-4" : "pt-1")}>
          <SortableContext items={issues.map((i) => i.id)} strategy={verticalListSortingStrategy}>
            {issues.map((issue) => (
              <div key={issue.id} className="relative">
                {onAddIssueToStatus && <InlineIssueCreate issue={issue} dragging={dragging} groupBy={groupBy} onCreated={onIssueCreated} />}
                <IssueCard issue={issue} onClick={onIssueClick} statuses={statuses} onMove={onMoveIssue} moving={movingIssueIds?.has(issue.id)} />
              </div>
            ))}
          </SortableContext>

        </div>
      </div>
      {loadMore && (
        <button type="button" onClick={loadMore} aria-label={`Load more ${status.name} issues`} disabled={loadingMore}
          className="mx-2 min-h-10 rounded-md border border-border/80 px-2 text-sm font-medium text-primary hover:bg-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60">
          {loadingMore ? "Loading issues…" : "Load more issues"}
        </button>
      )}
      {onAddIssueToStatus && <button type="button"
        onClick={() => onAddIssueToStatus(status.id)}
        aria-label={`Add issue to ${status.name}`}
        className="min-h-10 m-2 mt-1 inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-dashed border-border/80 bg-card/50 px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/60 hover:bg-card hover:text-primary"
      >
        <Plus size={14} aria-hidden="true" /> Add issue
      </button>}
    </section>
  );
}
