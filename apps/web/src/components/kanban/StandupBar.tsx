import { ChevronLeft, ChevronRight, Users, X } from "lucide-react";
import type { Issue } from "../../types";
import { Button } from "../ui/Button";
import { cn } from "../../lib/utils";

export const UNASSIGNED_STANDUP_ID = "__unassigned__";

export interface StandupParticipant {
  id: string;
  name: string;
  total: number;
  active: number;
  updatedRecently: number;
  overdue: number;
}

export function buildStandupParticipants(issues: readonly Issue[]): StandupParticipant[] {
  const now = Date.now();
  const dayAgo = now - 86_400_000;
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayMs = todayStart.getTime();

  const map = new Map<string, StandupParticipant>();

  for (const issue of issues) {
    const id = issue.assignee_id ?? UNASSIGNED_STANDUP_ID;
    const name = issue.assignee_name || "Unassigned";
    let entry = map.get(id);
    if (!entry) {
      entry = { id, name, total: 0, active: 0, updatedRecently: 0, overdue: 0 };
      map.set(id, entry);
    }
    entry.total += 1;
    if (issue.status_category === "Active") entry.active += 1;
    if (issue.updated_at) {
      const updatedMs = new Date(issue.updated_at).getTime();
      if (!Number.isNaN(updatedMs) && updatedMs >= dayAgo) {
        entry.updatedRecently += 1;
      }
    }
    if (issue.due_date && issue.status_category !== "Done") {
      const due = new Date(issue.due_date);
      if (!Number.isNaN(due.getTime())) {
        const dueDay = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime();
        if (dueDay < todayMs) entry.overdue += 1;
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.id === UNASSIGNED_STANDUP_ID) return 1;
    if (b.id === UNASSIGNED_STANDUP_ID) return -1;
    return b.active - a.active || a.name.localeCompare(b.name);
  });
}

export function StandupBar({
  participants,
  activeId,
  onSelect,
  onClose,
}: {
  participants: StandupParticipant[];
  activeId: string | null;
  onSelect: (id: string | null) => void;
  onClose: () => void;
}) {
  const currentIndex = activeId ? participants.findIndex((p) => p.id === activeId) : -1;
  const current = currentIndex >= 0 ? participants[currentIndex] : null;

  const step = (delta: number) => {
    if (participants.length === 0) return;
    if (currentIndex < 0) {
      onSelect(delta > 0 ? participants[0].id : participants[participants.length - 1].id);
      return;
    }
    const nextIndex = (currentIndex + delta + participants.length) % participants.length;
    onSelect(participants[nextIndex].id);
  };

  return (
    <div
      role="region"
      aria-label="Daily standup mode"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/35 bg-primary/[0.06] px-4 py-2.5 text-sm"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
          <Users className="h-4 w-4" aria-hidden="true" />
          Standup
        </span>
        <div className="inline-flex items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant="outline"
            aria-label="Previous team member"
            disabled={participants.length === 0}
            onClick={() => step(-1)}
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            aria-label="Next team member"
            disabled={participants.length === 0}
            onClick={() => step(1)}
          >
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => onSelect(null)}
            aria-pressed={activeId === null}
            className={cn(
              "rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
              activeId === null
                ? "bg-primary text-primary-foreground"
                : "bg-card text-foreground hover:bg-accent",
            )}
          >
            Everyone
          </button>
          {participants.map((person) => (
            <button
              key={person.id}
              type="button"
              onClick={() => onSelect(person.id)}
              aria-pressed={activeId === person.id}
              className={cn(
                "rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                activeId === person.id
                  ? "bg-primary text-primary-foreground"
                  : "bg-card text-foreground hover:bg-accent",
              )}
            >
              {person.name}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs">
        {current && (
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <span className="font-semibold text-foreground">{current.name}:</span>
            <span>{current.active} active</span>
            <span>·</span>
            <span>{current.updatedRecently} updated 24h</span>
            {current.overdue > 0 && (
              <>
                <span>·</span>
                <span className="font-semibold text-destructive">{current.overdue} overdue</span>
              </>
            )}
          </div>
        )}
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={onClose}
          aria-label="Exit standup mode"
          className="gap-1 text-muted-foreground hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          Exit
        </Button>
      </div>
    </div>
  );
}
