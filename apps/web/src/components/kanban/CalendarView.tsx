import { useMemo, useState } from "react";
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  isToday,
  parseISO,
  startOfMonth,
  startOfWeek,
  subMonths,
} from "date-fns";
import { ChevronLeft, ChevronRight, Calendar as CalendarIcon } from "lucide-react";
import type { Issue } from "../../types";
import { Button } from "../ui/Button";
import { IssueTypeIcon } from "../issues/IssueTypeIcon";
import { cn } from "../../lib/utils";

interface CalendarViewProps {
  issues: Issue[];
  onIssueClick: (issue: Issue) => void;
  initialDate?: Date;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function priorityDot(priority: string): string {
  switch (priority.toLowerCase()) {
    case "urgent":
    case "highest":
      return "bg-destructive";
    case "high":
      return "bg-warning";
    case "medium":
      return "bg-primary";
    default:
      return "bg-muted-foreground/60";
  }
}

export function CalendarView({ issues, onIssueClick, initialDate }: CalendarViewProps) {
  const [currentMonth, setCurrentMonth] = useState<Date>(() => startOfMonth(initialDate ?? new Date()));

  const { scheduledByDay, unscheduled } = useMemo(() => {
    const byDay = new Map<string, Issue[]>();
    const noDue: Issue[] = [];
    for (const issue of issues) {
      if (!issue.due_date) {
        noDue.push(issue);
        continue;
      }
      const parsed = parseISO(issue.due_date);
      if (Number.isNaN(parsed.getTime())) {
        noDue.push(issue);
        continue;
      }
      const key = format(parsed, "yyyy-MM-dd");
      const list = byDay.get(key) ?? [];
      list.push(issue);
      byDay.set(key, list);
    }
    return { scheduledByDay: byDay, unscheduled: noDue };
  }, [issues]);

  const days = useMemo(() => {
    const monthStart = startOfMonth(currentMonth);
    const monthEnd = endOfMonth(currentMonth);
    return eachDayOfInterval({
      start: startOfWeek(monthStart, { weekStartsOn: 0 }),
      end: endOfWeek(monthEnd, { weekStartsOn: 0 }),
    });
  }, [currentMonth]);

  const today = new Date();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-3">
        <div className="flex items-center gap-2">
          <CalendarIcon className="h-4 w-4 text-primary" aria-hidden="true" />
          <h2 className="text-base font-semibold text-foreground">
            {format(currentMonth, "MMMM yyyy")}
          </h2>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Previous month"
            onClick={() => setCurrentMonth((m) => subMonths(m, 1))}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setCurrentMonth(startOfMonth(new Date()))}
          >
            Today
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Next month"
            onClick={() => setCurrentMonth((m) => addMonths(m, 1))}
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <div className="min-w-[640px]">
          <div className="grid grid-cols-7 border-b border-border bg-secondary/40 text-xs font-semibold text-muted-foreground">
            {WEEKDAYS.map((day) => (
              <div key={day} className="px-2.5 py-2 text-center">
                {day}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 divide-x divide-y divide-border">
            {days.map((day) => {
              const key = format(day, "yyyy-MM-dd");
              const dayIssues = scheduledByDay.get(key) ?? [];
              const inMonth = isSameMonth(day, currentMonth);
              const todayCell = isToday(day);
              const isPast = day < today && !isSameDay(day, today);

              return (
                <div
                  key={key}
                  data-date={key}
                  className={cn(
                    "min-h-28 p-2 transition-colors",
                    !inMonth && "bg-secondary/20 text-muted-foreground/70",
                    todayCell && "bg-primary/5",
                  )}
                >
                  <div className="mb-1.5 flex items-center justify-between">
                    <span
                      className={cn(
                        "inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium tabular-nums",
                        todayCell && "bg-primary font-semibold text-primary-foreground",
                      )}
                    >
                      {format(day, "d")}
                    </span>
                    {dayIssues.length > 0 && (
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {dayIssues.length}
                      </span>
                    )}
                  </div>

                  <div className="space-y-1">
                    {dayIssues.map((issue) => (
                      <button
                        key={issue.id}
                        type="button"
                        onClick={() => onIssueClick(issue)}
                        className={cn(
                          "flex w-full items-center gap-1.5 rounded-md border px-1.5 py-1 text-left text-xs transition-colors hover:border-primary/50 hover:bg-accent/60",
                          isPast
                            ? "border-destructive/30 bg-destructive/5 text-foreground"
                            : "border-border bg-background text-foreground",
                        )}
                        title={`${issue.identifier}: ${issue.title} (${issue.status_name})`}
                      >
                        <span
                          className={cn("h-1.5 w-1.5 shrink-0 rounded-full", priorityDot(issue.priority))}
                          aria-hidden="true"
                        />
                        <IssueTypeIcon type={issue.type} className="h-3 w-3 shrink-0" />
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                          {issue.identifier}
                        </span>
                        <span className="truncate font-medium">{issue.title}</span>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {unscheduled.length > 0 && (
        <section aria-label="Unscheduled issues" className="rounded-xl border border-border bg-card p-4">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            No due date ({unscheduled.length})
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {unscheduled.map((issue) => (
              <button
                key={issue.id}
                type="button"
                onClick={() => onIssueClick(issue)}
                className="inline-flex max-w-xs items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-xs hover:border-primary/50 hover:bg-accent/60"
              >
                <IssueTypeIcon type={issue.type} className="h-3 w-3 shrink-0" />
                <span className="font-mono text-[11px] text-muted-foreground">{issue.identifier}</span>
                <span className="truncate font-medium text-foreground">{issue.title}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
