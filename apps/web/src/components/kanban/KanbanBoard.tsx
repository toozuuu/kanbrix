import React, { useEffect, useRef, useState } from "react";
import {
  DndContext,
  DragOverlay,
  closestCorners,
  pointerWithin,
  type CollisionDetection,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragStartEvent,
  type DragEndEvent,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Issue, IssueStatus } from "../../types";
import { KanbanColumn } from "./KanbanColumn";
import { IssueCard, type BoardDensity, type SlaBadgeInfo } from "./IssueCard";
import { api } from "../../lib/api";
import { cn } from "../../lib/utils";
import { useToast } from "../ui/Toast";
import "./board.css";
interface KanbanBoardProps {
  statuses: IssueStatus[];
  issues: Issue[];
  nextPositions: Map<string, number>;
  loadMore?: (id: string) => void;
  loadingMore?: ReadonlySet<string>;
  movingIssueIds?: ReadonlySet<string>;
  onMoveIssue?: (issue: Issue, statusId: string) => void;
  onIssueClick: (issue: Issue) => void;
  onAddIssueToStatus?: (statusId: string) => void;
  onIssueCreated: () => void;
  groupBy?: "assignee" | "priority" | "type";
  onRefresh: () => void;
  canManageWorkflow?: boolean;
  onEditColumn?: (statusId: string, patch: { name: string; category: string }) => Promise<void>;
  columnBusy?: boolean;
  selectable?: boolean;
  selectedIssueIds?: ReadonlySet<string>;
  onToggleSelect?: (issueId: string) => void;
  density?: BoardDensity;
  highlightAssigneeId?: string | null;
  slaByIssueId?: ReadonlyMap<string, SlaBadgeInfo>;
}

export function KanbanBoard({
  statuses,
  issues: initialIssues,
  nextPositions, loadMore, loadingMore, movingIssueIds, onMoveIssue,
  onIssueClick,
  onAddIssueToStatus,
  onIssueCreated,
  groupBy,
  onRefresh,
  canManageWorkflow,
  onEditColumn,
  columnBusy,
  selectable,
  selectedIssueIds,
  onToggleSelect,
  density = "comfortable",
  highlightAssigneeId,
  slaByIssueId,
}: KanbanBoardProps) {
  const [issues, setIssues] = useState<Issue[]>(initialIssues);
  const [activeIssue, setActiveIssue] = useState<Issue | null>(null);
  const [canPan, setCanPan] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [scrollEdges, setScrollEdges] = useState({ left: false, right: false });
  const scrollRef = useRef<HTMLDivElement>(null);
  const panCleanupRef = useRef<(() => void) | null>(null);
  const inFlightMovesRef = useRef(new Map<string, Issue>());
  const { toast } = useToast();

  React.useEffect(() => {
    if (inFlightMovesRef.current.size === 0) {
      setIssues(initialIssues);
      return;
    }
    setIssues(initialIssues.map((item) => inFlightMovesRef.current.get(item.id) ?? item));
  }, [initialIssues]);

  const updateScrollState = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanPan(maxScroll > 1);
    setScrollEdges((prev) => {
      const left = el.scrollLeft > 4;
      const right = maxScroll - el.scrollLeft > 4;
      return prev.left === left && prev.right === right ? prev : { left, right };
    });
  }, []);

  useEffect(() => {
    void statuses.length;
    void issues.length;
    const el = scrollRef.current;
    if (!el) return;
    updateScrollState();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateScrollState);
    observer.observe(el);
    return () => observer.disconnect();
  }, [statuses.length, issues.length, updateScrollState]);

  const scrollBoardBy = (delta: number) => {
    scrollRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  };

  useEffect(() => () => panCleanupRef.current?.(), []);

  const handleBoardPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    const el = scrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    if (
      event.target instanceof Element &&
      event.target.closest(
        "button, a, input, textarea, select, option, label, form, [role='button'], [data-issue-card]",
      )
    ) {
      return;
    }

    panCleanupRef.current?.();
    const startX = event.clientX;
    const startScrollLeft = el.scrollLeft;
    let active = false;

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      if (!active && Math.abs(dx) < 4) return;
      if (!active) {
        active = true;
        setIsPanning(true);
      }
      el.scrollLeft = startScrollLeft - dx;
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      panCleanupRef.current = null;
      setIsPanning(false);
    };

    panCleanupRef.current = cleanup;
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
  };

  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: {
        distance: 4, // 4px drag before activating prevents accidental drags on click
      },
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: 200, // Press-and-hold on touch devices lets Safari/Firefox scroll naturally
        tolerance: 6,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleDragStart = (event: DragStartEvent) => {
    const { active } = event;
    const issue = issues.find((i) => i.id === active.id);
    if (issue) setActiveIssue(issue);
  };

  const issuesByStatus = React.useMemo(() => {
    const columns = new Map<string, Issue[]>();
    for (const issue of issues) {
      const column = columns.get(issue.status_id);
      if (column) column.push(issue);
      else columns.set(issue.status_id, [issue]);
    }
    for (const column of columns.values()) {
      column.sort((a, b) => a.position - b.position);
    }
    return columns;
  }, [issues]);

  const handleDragEnd = async ({ active, over }: DragEndEvent) => {
    setActiveIssue(null);
    if (!over || active.id === over.id) return;

    const activeId = active.id;
    const issue = issues.find((item) => item.id === activeId);
    const targetCard: Issue | undefined = over.data.current?.issue;
    const status = statuses.find((item) => item.id === (targetCard?.status_id ?? over.id));
    if (!issue || !status) return;

    const column = issuesByStatus.get(status.id) ?? [];
    const remaining = column.filter((item) => item.id !== activeId);
    const index = targetCard ? column.findIndex((item) => item.id === targetCard.id) : remaining.length;
    if (index < 0 || (issue.status_id === status.id && column[index]?.id === activeId)) return;

    const before = remaining[index - 1]?.position;
    const after = remaining[index]?.position ?? nextPositions.get(status.id);
    const newPosition = before === undefined
      ? (after === undefined ? 1000 : after - 1000)
      : (after === undefined ? before + 1000 : (before + after) / 2);
    const currentStatusId = status.id;
    const previousIssue = issue;
    const optimisticIssue: Issue = {
      ...issue,
      status_id: status.id,
      status_name: status.name,
      status_category: status.category,
      position: newPosition,
    };
    inFlightMovesRef.current.set(issue.id, optimisticIssue);
    setIssues((prev) => prev.map((item) => (item.id === activeId ? optimisticIssue : item)));

    try {
      await api.issues.reorder(issue.id, {
        status_id: currentStatusId,
        position: newPosition,
      });
      inFlightMovesRef.current.delete(issue.id);
      onRefresh();
      if (previousIssue.status_id !== currentStatusId) {
        toast(`Moved ${issue.identifier} to ${status.name}`, "info", {
          actionLabel: "Undo",
          onAction: () => {
            inFlightMovesRef.current.set(issue.id, previousIssue);
            setIssues((prev) => prev.map((item) => (item.id === issue.id ? previousIssue : item)));
            void api.issues
              .reorder(issue.id, {
                status_id: previousIssue.status_id,
                position: previousIssue.position,
              })
              .then(() => {
                inFlightMovesRef.current.delete(issue.id);
                onRefresh();
              })
              .catch((err) => {
                inFlightMovesRef.current.delete(issue.id);
                toast(err instanceof Error ? err.message : "Could not undo move.", "error");
                onRefresh();
              });
          },
        });
      }
    } catch (error) {
      inFlightMovesRef.current.delete(issue.id);
      setIssues((prev) => prev.map((item) => (item.id === issue.id ? previousIssue : item)));
      toast(error instanceof Error ? error.message : "Could not move issue.", "error");
      onRefresh(); // rollback to server state
    }
  };

  const collisionDetection: CollisionDetection = (args) => {
    const pointer = pointerWithin(args);
    return pointer.length > 0 ? pointer : closestCorners(args);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={handleDragStart}
      onDragCancel={() => setActiveIssue(null)}
      onDragEnd={handleDragEnd}
    >
      <div className="relative">
        {scrollEdges.left && (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-px left-px z-10 w-10 rounded-l-[13px] bg-gradient-to-r from-card/90 to-transparent"
            />
            <button
              type="button"
              aria-label="Scroll board left"
              onClick={() => scrollBoardBy(-320)}
              className="absolute left-2 top-1/2 z-20 grid size-8 -translate-y-1/2 place-items-center rounded-full border border-border bg-card/95 text-foreground shadow-md transition-colors hover:bg-accent"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
          </>
        )}
        {scrollEdges.right && (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-px right-px z-10 w-10 rounded-r-[13px] bg-gradient-to-l from-card/90 to-transparent"
            />
            <button
              type="button"
              aria-label="Scroll board right"
              onClick={() => scrollBoardBy(320)}
              className="absolute right-2 top-1/2 z-20 grid size-8 -translate-y-1/2 place-items-center rounded-full border border-border bg-card/95 text-foreground shadow-md transition-colors hover:bg-accent"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </>
        )}
      <div
        ref={scrollRef}
        data-board-scroll
        onScroll={updateScrollState}
        onPointerDown={handleBoardPointerDown}
        className={cn(
          "board-surface flex gap-3 overflow-x-auto overscroll-x-contain p-4",
          canPan && !isPanning && "cursor-grab",
          isPanning && "cursor-grabbing select-none",
        )}
      >
        {statuses.map((status) => {
          const columnIssues = issuesByStatus.get(status.id) ?? [];

          return (
            <KanbanColumn
              key={status.id}
              status={status}
              issues={columnIssues}
              loadMore={loadMore && nextPositions.has(status.id) ? () => loadMore(status.id) : undefined}
              loadingMore={loadingMore?.has(status.id)}
              statuses={statuses}
              movingIssueIds={movingIssueIds}
              onMoveIssue={onMoveIssue}
              onIssueClick={onIssueClick}
              onAddIssueToStatus={onAddIssueToStatus}
              onIssueCreated={onIssueCreated}
              dragging={Boolean(activeIssue)}
              groupBy={groupBy}
              onEditColumn={canManageWorkflow ? onEditColumn : undefined}
              columnBusy={columnBusy}
              selectable={selectable}
              selectedIssueIds={selectedIssueIds}
              onToggleSelect={onToggleSelect}
              density={density}
              highlightAssigneeId={highlightAssigneeId}
              slaByIssueId={slaByIssueId}
            />
          );
        })}
      </div>
      </div>

      <DragOverlay>
        {activeIssue ? <IssueCard issue={activeIssue} isOverlay density={density} /> : null}
      </DragOverlay>
    </DndContext>
  );
}
