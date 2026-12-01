import { useMemo } from "react";
import { CalendarRange, Flag, Layers } from "lucide-react";
import type { Issue, Release, Sprint } from "../../types";
import { Avatar } from "../ui/Avatar";
import { IssueTypeIcon } from "../issues/IssueTypeIcon";
import { cn } from "../../lib/utils";

const DAY_MS = 24 * 60 * 60 * 1000;

export type TimelineSpan = {
  startMs: number;
  endMs: number;
  hasExplicitRange: boolean;
};

export function parseDayMs(value?: string | null): number | null {
  if (!value) return null;
  const isoDay = value.slice(0, 10);
  const parsed = Date.parse(`${isoDay}T00:00:00Z`);
  if (!Number.isNaN(parsed)) return parsed;
  const fallback = Date.parse(value);
  return Number.isNaN(fallback) ? null : Math.floor(fallback / DAY_MS) * DAY_MS;
}

export function computeIssueSpan(issue: Issue): TimelineSpan {
  const startRaw = parseDayMs(issue.start_date);
  const dueRaw = parseDayMs(issue.due_date);
  const createdRaw = parseDayMs(issue.created_at) ?? Math.floor(Date.now() / DAY_MS) * DAY_MS;

  if (startRaw !== null && dueRaw !== null) {
    return {
      startMs: Math.min(startRaw, dueRaw),
      endMs: Math.max(startRaw, dueRaw) + DAY_MS,
      hasExplicitRange: true,
    };
  }
  if (startRaw !== null) {
    return {
      startMs: startRaw,
      endMs: startRaw + 5 * DAY_MS,
      hasExplicitRange: true,
    };
  }
  if (dueRaw !== null) {
    const start = Math.min(createdRaw, dueRaw - 3 * DAY_MS);
    return {
      startMs: start,
      endMs: Math.max(start + DAY_MS, dueRaw + DAY_MS),
      hasExplicitRange: true,
    };
  }
  return {
    startMs: createdRaw,
    endMs: createdRaw + 4 * DAY_MS,
    hasExplicitRange: false,
  };
}

export function computeTimelineWindow(spans: Array<{ startMs: number; endMs: number }>, nowMs = Date.now()) {
  const todayMs = Math.floor(nowMs / DAY_MS) * DAY_MS;
  if (spans.length === 0) {
    const minMs = todayMs - 7 * DAY_MS;
    const maxMs = todayMs + 21 * DAY_MS;
    return { minMs, maxMs, totalDays: Math.round((maxMs - minMs) / DAY_MS) };
  }
  let minMs = Math.min(...spans.map((s) => s.startMs));
  let maxMs = Math.max(...spans.map((s) => s.endMs));
  minMs -= 2 * DAY_MS;
  maxMs += 5 * DAY_MS;
  const minSpan = 21 * DAY_MS;
  if (maxMs - minMs < minSpan) {
    maxMs = minMs + minSpan;
  }
  const totalDays = Math.max(1, Math.round((maxMs - minMs) / DAY_MS));
  return { minMs, maxMs, totalDays };
}

function formatShortUtcDate(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function barToneForCategory(category: string): string {
  const lower = category.toLowerCase();
  if (lower.includes("done") || lower.includes("complete")) {
    return "bg-emerald-500/85 text-white hover:bg-emerald-500";
  }
  if (lower.includes("progress") || lower.includes("active") || lower.includes("review")) {
    return "bg-primary/90 text-primary-foreground hover:bg-primary";
  }
  return "bg-secondary-foreground/70 text-background hover:bg-secondary-foreground/85";
}

interface TimelineViewProps {
  issues: Issue[];
  sprints?: Sprint[];
  releases?: Release[];
  onIssueClick: (issue: Issue) => void;
}

export function TimelineView({
  issues,
  sprints = [],
  releases = [],
  onIssueClick,
}: TimelineViewProps) {
  const todayMs = useMemo(() => Math.floor(Date.now() / DAY_MS) * DAY_MS, []);

  const issueRows = useMemo(
    () =>
      issues.map((issue) => ({
        issue,
        span: computeIssueSpan(issue),
      })),
    [issues],
  );

  const sprintRows = useMemo(
    () =>
      sprints
        .filter((s) => s.start_date || s.end_date)
        .map((sprint) => {
          const startMs = parseDayMs(sprint.start_date) ?? parseDayMs(sprint.created_at) ?? todayMs;
          const endRaw = parseDayMs(sprint.end_date);
          const endMs = endRaw !== null ? Math.max(startMs + DAY_MS, endRaw + DAY_MS) : startMs + 14 * DAY_MS;
          return { sprint, startMs, endMs };
        }),
    [sprints, todayMs],
  );

  const releaseRows = useMemo(
    () =>
      releases
        .filter((r) => r.start_date || r.release_date)
        .map((release) => {
          const startRaw = parseDayMs(release.start_date);
          const relRaw = parseDayMs(release.release_date);
          const startMs = startRaw ?? relRaw ?? todayMs;
          const endMs = (relRaw ?? startRaw ?? todayMs) + DAY_MS;
          return {
            release,
            startMs: Math.min(startMs, endMs - DAY_MS),
            endMs: Math.max(startMs + DAY_MS, endMs),
          };
        }),
    [releases, todayMs],
  );

  const { minMs, maxMs, totalDays } = useMemo(() => {
    const allSpans = [
      ...issueRows.map((r) => r.span),
      ...sprintRows.map((r) => ({ startMs: r.startMs, endMs: r.endMs })),
      ...releaseRows.map((r) => ({ startMs: r.startMs, endMs: r.endMs })),
    ];
    return computeTimelineWindow(allSpans, todayMs);
  }, [issueRows, sprintRows, releaseRows, todayMs]);

  const dayWidth = totalDays > 60 ? 22 : totalDays > 35 ? 28 : 36;
  const trackWidth = totalDays * dayWidth;
  const ticks = useMemo(() => {
    const step = totalDays > 60 ? 7 : totalDays > 30 ? 5 : 3;
    const out: Array<{ ms: number; left: number; label: string }> = [];
    for (let day = 0; day < totalDays; day += step) {
      const ms = minMs + day * DAY_MS;
      out.push({ ms, left: day * dayWidth, label: formatShortUtcDate(ms) });
    }
    return out;
  }, [minMs, totalDays, dayWidth]);

  const toBarStyle = (startMs: number, endMs: number) => {
    const clampedStart = Math.max(minMs, startMs);
    const clampedEnd = Math.min(maxMs, Math.max(clampedStart + DAY_MS, endMs));
    const left = ((clampedStart - minMs) / DAY_MS) * dayWidth;
    const width = Math.max(dayWidth * 0.75, ((clampedEnd - clampedStart) / DAY_MS) * dayWidth);
    return { left, width };
  };

  const todayLeft =
    todayMs >= minMs && todayMs <= maxMs ? ((todayMs - minMs) / DAY_MS) * dayWidth : null;

  if (issues.length === 0 && sprintRows.length === 0 && releaseRows.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center">
        <CalendarRange className="mx-auto h-7 w-7 text-muted-foreground" aria-hidden="true" />
        <p className="mt-2 font-semibold text-foreground">Nothing on the timeline yet</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Add issues, sprints, or releases with start and due dates to visualize your roadmap.
        </p>
      </div>
    );
  }

  return (
    <section
      aria-label="Project timeline"
      className="overflow-hidden rounded-xl border border-border bg-card shadow-[var(--shadow-sm)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/75 px-4 py-3 text-xs text-muted-foreground">
        <div className="flex items-center gap-2 font-medium text-foreground">
          <CalendarRange className="h-4 w-4 text-primary" aria-hidden="true" />
          <span>Roadmap Timeline</span>
          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground tabular-nums">
            {issues.length} {issues.length === 1 ? "issue" : "issues"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-primary/90" aria-hidden="true" />
            In progress
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500/85" aria-hidden="true" />
            Done
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-amber-500/80" aria-hidden="true" />
            Release
          </span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <div className="min-w-max">
          {/* Date Header */}
          <div className="flex border-b border-border/75 bg-secondary/35 text-xs font-medium text-muted-foreground">
            <div className="sticky left-0 z-20 w-64 shrink-0 border-r border-border/75 bg-secondary/95 px-3 py-2 backdrop-blur-sm">
              Item
            </div>
            <div className="relative h-9 shrink-0" style={{ width: trackWidth }}>
              {ticks.map((tick) => (
                <div
                  key={tick.ms}
                  className="absolute top-0 flex h-full items-center border-l border-border/50 pl-1.5 text-[11px] tabular-nums"
                  style={{ left: tick.left }}
                >
                  {tick.label}
                </div>
              ))}
              {todayLeft !== null && (
                <div
                  className="pointer-events-none absolute top-0 h-full border-l-2 border-destructive/75"
                  style={{ left: todayLeft }}
                  title="Today"
                />
              )}
            </div>
          </div>

          {/* Sprints Milestone Rows */}
          {sprintRows.map(({ sprint, startMs, endMs }) => {
            const { left, width } = toBarStyle(startMs, endMs);
            return (
              <div
                key={`sprint-${sprint.id}`}
                className="flex items-center border-b border-border/50 bg-primary/[0.03] text-xs"
              >
                <div className="sticky left-0 z-10 flex w-64 shrink-0 items-center gap-2 border-r border-border/75 bg-card/95 px-3 py-2 backdrop-blur-sm">
                  <Layers className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="truncate font-semibold text-foreground">{sprint.name}</span>
                  <span className="ml-auto rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium capitalize text-primary">
                    {sprint.status}
                  </span>
                </div>
                <div className="relative h-9 shrink-0" style={{ width: trackWidth }}>
                  {todayLeft !== null && (
                    <div
                      className="pointer-events-none absolute top-0 h-full border-l border-destructive/40"
                      style={{ left: todayLeft }}
                    />
                  )}
                  <div
                    className="absolute top-1.5 flex h-6 items-center overflow-hidden rounded-md border border-primary/35 bg-primary/15 px-2 text-[11px] font-semibold text-primary"
                    style={{ left, width }}
                    title={`${sprint.name} (${formatShortUtcDate(startMs)} – ${formatShortUtcDate(endMs - DAY_MS)})`}
                  >
                    <span className="truncate">{sprint.name}</span>
                  </div>
                </div>
              </div>
            );
          })}

          {/* Releases Milestone Rows */}
          {releaseRows.map(({ release, startMs, endMs }) => {
            const { left, width } = toBarStyle(startMs, endMs);
            return (
              <div
                key={`release-${release.id}`}
                className="flex items-center border-b border-border/50 bg-amber-500/[0.04] text-xs"
              >
                <div className="sticky left-0 z-10 flex w-64 shrink-0 items-center gap-2 border-r border-border/75 bg-card/95 px-3 py-2 backdrop-blur-sm">
                  <Flag className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden="true" />
                  <span className="truncate font-semibold text-foreground">{release.name}</span>
                  <span className="ml-auto rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium capitalize text-amber-700 dark:text-amber-300">
                    {release.status}
                  </span>
                </div>
                <div className="relative h-9 shrink-0" style={{ width: trackWidth }}>
                  {todayLeft !== null && (
                    <div
                      className="pointer-events-none absolute top-0 h-full border-l border-destructive/40"
                      style={{ left: todayLeft }}
                    />
                  )}
                  <div
                    className="absolute top-1.5 flex h-6 items-center overflow-hidden rounded-md border border-amber-500/40 bg-amber-500/20 px-2 text-[11px] font-semibold text-amber-800 dark:text-amber-200"
                    style={{ left, width }}
                    title={`Release ${release.name} (${formatShortUtcDate(startMs)} – ${formatShortUtcDate(endMs - DAY_MS)})`}
                  >
                    <span className="truncate">{release.name}</span>
                  </div>
                </div>
              </div>
            );
          })}

          {/* Issue Rows */}
          {issueRows.map(({ issue, span }) => {
            const { left, width } = toBarStyle(span.startMs, span.endMs);
            return (
              <div
                key={issue.id}
                className="flex items-center border-b border-border/40 text-xs transition-colors last:border-b-0 hover:bg-accent/30"
              >
                <button
                  type="button"
                  onClick={() => onIssueClick(issue)}
                  className="sticky left-0 z-10 flex w-64 shrink-0 items-center gap-2 border-r border-border/75 bg-card/95 px-3 py-2.5 text-left backdrop-blur-sm hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <IssueTypeIcon type={issue.type} className="h-3.5 w-3.5 shrink-0" />
                  <span className="shrink-0 font-mono text-[11px] font-semibold text-muted-foreground">
                    {issue.identifier}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                    {issue.title}
                  </span>
                </button>
                <div className="relative h-10 shrink-0" style={{ width: trackWidth }}>
                  {todayLeft !== null && (
                    <div
                      className="pointer-events-none absolute top-0 h-full border-l border-destructive/35"
                      style={{ left: todayLeft }}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => onIssueClick(issue)}
                    style={{ left, width }}
                    title={`${issue.identifier}: ${issue.title} (${formatShortUtcDate(span.startMs)} – ${formatShortUtcDate(span.endMs - DAY_MS)})`}
                    className={cn(
                      "absolute top-2 flex h-6 items-center gap-1.5 overflow-hidden rounded-md px-2 text-[11px] font-medium shadow-xs transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
                      barToneForCategory(issue.status_category),
                      !span.hasExplicitRange && "opacity-75 ring-1 ring-inset ring-white/25",
                    )}
                  >
                    {issue.assignee_name && (
                      <Avatar
                        name={issue.assignee_name}
                        src={issue.assignee_avatar_url}
                        size="sm"
                        className="h-4 w-4 shrink-0 text-[9px]"
                      />
                    )}
                    <span className="truncate">{issue.title}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
