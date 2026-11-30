import { Bug, CheckSquare, Zap } from "lucide-react";
import { cn, getTypeBadge } from "../../lib/utils";

export function IssueTypeIcon({
  type,
  className,
}: {
  type: string;
  className?: string;
}) {
  const normalized = type.toLowerCase();
  const base = cn("h-3.5 w-3.5 shrink-0", className);

  switch (normalized) {
    case "story":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={base} aria-hidden="true">
          <rect
            x="2.5"
            y="1.75"
            width="11"
            height="12.5"
            rx="1.75"
            className="fill-slate-200 stroke-slate-400 dark:fill-slate-700 dark:stroke-slate-500"
            strokeWidth="1.1"
          />
          <path d="M5 1.75h3.5v6.2L6.75 6.4 5 7.95V1.75Z" className="fill-rose-500" />
        </svg>
      );
    case "bug":
      return <Bug className={cn(base, "text-rose-500")} aria-hidden="true" />;
    case "defect":
      return <Bug className={cn(base, "text-amber-500")} aria-hidden="true" />;
    case "epic":
      return <Zap className={cn(base, "fill-amber-400 text-amber-500")} aria-hidden="true" />;
    case "sub-task":
    case "subtask":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={cn(base, "text-sky-500")} aria-hidden="true">
          <rect x="2" y="2" width="6.5" height="6.5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
          <rect x="7.5" y="7.5" width="6.5" height="6.5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "task":
    default:
      return <CheckSquare className={cn(base, "text-sky-500")} aria-hidden="true" />;
  }
}

export function IssueTypeBadge({
  type,
  className,
}: {
  type: string;
  className?: string;
}) {
  const badge = getTypeBadge(type);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium",
        badge.color,
        className,
      )}
    >
      <IssueTypeIcon type={type} className="h-3.5 w-3.5" />
      <span>{badge.label}</span>
    </span>
  );
}
