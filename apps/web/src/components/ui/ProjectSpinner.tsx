import { cn } from "../../lib/utils";

export interface ProjectSpinnerProps {
  message?: string;
  subMessage?: string;
  fullScreen?: boolean;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const markSizes = { sm: "size-4", md: "size-12", lg: "size-16" };

export function SpinnerArc({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn("project-spinner-svg", className)}
    >
      <circle
        cx="12"
        cy="12"
        r="9.5"
        stroke="currentColor"
        strokeOpacity="0.18"
        strokeWidth="2.5"
      />
      <circle
        cx="12"
        cy="12"
        r="9.5"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray="42 60"
        className="project-spinner-arc"
      />
    </svg>
  );
}

export function ProjectSpinner({
  message = "Loading project…",
  subMessage,
  fullScreen = false,
  size = "md",
  className,
}: ProjectSpinnerProps) {
  const inline = size === "sm" && !fullScreen;
  const markSize = fullScreen && size === "md" ? "lg" : size;
  const status = (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex min-w-0 items-center",
        inline ? "min-h-9 gap-2 text-sm text-muted-foreground" : "flex-col gap-3.5 text-center",
        className,
      )}
    >
      <span className={cn("project-loader-mark", markSizes[markSize])} aria-hidden="true">
        {inline ? (
          <SpinnerArc className="size-full text-primary" />
        ) : (
          <>
            <SpinnerArc className="size-full text-primary" />
            <span className="project-loader-board">
              <i />
              <i />
              <i />
            </span>
          </>
        )}
      </span>
      <span className="min-w-0 break-words">
        <span className={cn("block", !inline && "text-sm font-semibold tracking-tight text-foreground")}>
          {message}
        </span>
        {subMessage && (
          <small className="mt-1 block max-w-xs text-xs leading-relaxed text-muted-foreground">
            {subMessage}
          </small>
        )}
      </span>
    </div>
  );

  if (inline) return status;
  if (fullScreen) {
    return (
      <div className="fixed inset-0 z-50 grid place-items-center bg-background/85 p-6 backdrop-blur-sm">
        <div className="w-full max-w-xs rounded-2xl border border-border/80 bg-card px-6 py-8 shadow-[var(--shadow-lg)]">
          {status}
        </div>
      </div>
    );
  }

  return <div className="grid h-full min-h-[220px] w-full flex-1 place-items-center p-6">{status}</div>;
}

export default ProjectSpinner;
