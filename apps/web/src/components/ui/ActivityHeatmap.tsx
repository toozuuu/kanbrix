import { addDays, format, startOfWeek, subWeeks } from "date-fns";
import { useMemo } from "react";
import { cn } from "../../lib/utils";

const LEVELS = [
  {
    level: 0,
    cellClass: "fill-muted/70 stroke-border/60 dark:fill-secondary/60",
    swatchClass: "border-border/60 bg-muted/70 dark:bg-secondary/60",
  },
  {
    level: 1,
    cellClass: "fill-emerald-200 stroke-emerald-300/60 dark:fill-emerald-950 dark:stroke-emerald-800/70",
    swatchClass: "border-emerald-300/60 bg-emerald-200 dark:border-emerald-800/70 dark:bg-emerald-950",
  },
  {
    level: 2,
    cellClass: "fill-emerald-400 stroke-emerald-500/40 dark:fill-emerald-800 dark:stroke-emerald-700/70",
    swatchClass: "border-emerald-500/40 bg-emerald-400 dark:border-emerald-700/70 dark:bg-emerald-800",
  },
  {
    level: 3,
    cellClass: "fill-emerald-500 stroke-emerald-600/40 dark:fill-emerald-600 dark:stroke-emerald-500/60",
    swatchClass: "border-emerald-600/40 bg-emerald-500 dark:border-emerald-500/60 dark:bg-emerald-600",
  },
  {
    level: 4,
    cellClass: "fill-emerald-700 stroke-emerald-800/40 dark:fill-emerald-400 dark:stroke-emerald-300/60",
    swatchClass: "border-emerald-800/40 bg-emerald-700 dark:border-emerald-300/60 dark:bg-emerald-400",
  },
] as const;

const WEEKDAY_LABELS = [
  { row: 1, label: "Mon" },
  { row: 3, label: "Wed" },
  { row: 5, label: "Fri" },
] as const;

const CELL_SIZE = 11;
const CELL_GAP = 3;
const STEP = CELL_SIZE + CELL_GAP;
const LEFT_OFFSET = 28;
const TOP_OFFSET = 16;

function getHeatmapLevel(count: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0 || max <= 0) return 0;
  const ratio = count / max;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

/**
 * Aggregate ISO timestamp or YYYY-MM-DD date strings into daily counts keyed by YYYY-MM-DD.
 */
export function aggregateDailyCounts(timestamps: Iterable<string | null | undefined>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const raw of timestamps) {
    if (!raw) continue;
    const dayKey = raw.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) continue;
    counts[dayKey] = (counts[dayKey] ?? 0) + 1;
  }
  return counts;
}

export interface ActivityHeatmapProps {
  counts: Record<string, number>;
  unitLabel?: string;
  subtitle?: string;
  weeks?: number;
  referenceDate?: Date;
  className?: string;
}

/**
 * GitHub-style 53-week contribution calendar heatmap rendered as a lightweight SVG.
 */
export function ActivityHeatmap({
  counts,
  unitLabel = "activities",
  subtitle,
  weeks = 52,
  referenceDate,
  className,
}: ActivityHeatmapProps) {
  const { cells, monthLabels, total, svgWidth, svgHeight } = useMemo(() => {
    const anchor = referenceDate ?? new Date();
    const endDay = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
    const start = startOfWeek(subWeeks(endDay, weeks), { weekStartsOn: 0 });

    const allDays: Array<{ date: Date; weekIdx: number; dayIdx: number; key: string; count: number }> = [];
    let sum = 0;
    let peak = 0;

    const totalGridCells = (weeks + 1) * 7;
    for (let i = 0; i < totalGridCells; i++) {
      const candidate = addDays(start, i);
      if (candidate > endDay) break;
      const key = format(candidate, "yyyy-MM-dd");
      const count = counts[key] ?? 0;
      sum += count;
      if (count > peak) peak = count;
      allDays.push({
        date: candidate,
        weekIdx: Math.floor(i / 7),
        dayIdx: i % 7,
        key,
        count,
      });
    }

    const renderedCells = allDays.map((day) => ({
      ...day,
      level: getHeatmapLevel(day.count, peak),
      label: `${day.count} ${unitLabel} on ${format(day.date, "MMM d, yyyy")}`,
    }));

    const months = Array.from({ length: weeks + 1 }, (_, weekIdx) => {
      const colDate = addDays(start, weekIdx * 7);
      const prevDate = addDays(start, (weekIdx - 1) * 7);
      const showMonth = weekIdx === 0 || colDate.getMonth() !== prevDate.getMonth();
      return showMonth
        ? {
            key: format(colDate, "yyyy-MM-dd"),
            weekIdx,
            label: format(colDate, "MMM"),
          }
        : null;
    }).filter((item): item is { key: string; weekIdx: number; label: string } => item !== null);

    return {
      cells: renderedCells,
      monthLabels: months,
      total: sum,
      svgWidth: LEFT_OFFSET + (weeks + 1) * STEP,
      svgHeight: TOP_OFFSET + 7 * STEP,
    };
  }, [counts, referenceDate, unitLabel, weeks]);

  return (
    <div className={cn("min-w-0 space-y-2.5", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          <strong className="font-semibold text-foreground">{total}</strong>{" "}
          {total === 1 ? unitLabel.replace(/ies$/, "y").replace(/s$/, "") : unitLabel} in the last{" "}
          {weeks} weeks
          {subtitle ? ` · ${subtitle}` : ""}
        </span>
        <div className="flex items-center gap-1 text-[11px]" aria-hidden="true">
          <span>Less</span>
          {LEVELS.map((item) => (
            <span
              key={`legend-${item.level}`}
              className={cn("h-2.5 w-2.5 rounded-[2px] border", item.swatchClass)}
            />
          ))}
          <span>More</span>
        </div>
      </div>

      <div className="overflow-x-auto pb-1">
        <svg
          width={svgWidth}
          height={svgHeight}
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          role="img"
          aria-label={`${total} ${unitLabel} across the past ${weeks} weeks`}
          className="block min-w-max select-none"
        >
          {monthLabels.map((month) => (
            <text
              key={month.key}
              x={LEFT_OFFSET + month.weekIdx * STEP}
              y={10}
              className="fill-muted-foreground text-[10px]"
            >
              {month.label}
            </text>
          ))}
          {WEEKDAY_LABELS.map((day) => (
            <text
              key={day.label}
              x={0}
              y={TOP_OFFSET + day.row * STEP + 9}
              className="fill-muted-foreground text-[10px]"
            >
              {day.label}
            </text>
          ))}
          {cells.map((cell) => (
            <rect
              key={cell.key}
              x={LEFT_OFFSET + cell.weekIdx * STEP}
              y={TOP_OFFSET + cell.dayIdx * STEP}
              width={CELL_SIZE}
              height={CELL_SIZE}
              rx={2}
              ry={2}
              data-date={cell.key}
              data-level={cell.level}
              className={LEVELS[cell.level].cellClass}
            >
              <title>{cell.label}</title>
            </rect>
          ))}
        </svg>
      </div>
    </div>
  );
}
