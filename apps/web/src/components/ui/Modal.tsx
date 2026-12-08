import type React from "react";
import { useId } from "react";
import { cn } from "../../lib/utils";
import { X } from "lucide-react";
import { DialogTransition } from "./DialogTransition";

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLDialogElement>;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidth?: "sm" | "md" | "lg" | "xl" | "2xl" | "issue";
  variant?: "modal" | "drawer";
  headerContent?: React.ReactNode;
  headerActions?: React.ReactNode;
}

function datePickerOpen() {
  return Boolean(document.querySelector("[data-datefield-picker]"));
}

export function Modal({
  isOpen,
  onClose,
  onKeyDown,
  title,
  description,
  children,
  maxWidth = "md",
  variant = "modal",
  headerContent,
  headerActions,
}: ModalProps) {
  const titleId = useId();

  const maxWidths = {
    sm: "max-w-sm",
    md: "max-w-md",
    lg: "max-w-lg",
    xl: "max-w-xl",
    "2xl": "max-w-2xl",
    issue: "max-w-screen-xl",
  };

  return (
    <DialogTransition
      isOpen={isOpen}
      aria-label={headerContent ? title : undefined}
      aria-labelledby={headerContent ? undefined : titleId}
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (datePickerOpen()) return;
        onClose();
      }}
      onClick={(event) => {
        if (datePickerOpen()) return;
        if (event.target === event.currentTarget) onClose();
      }}
      className={cn(
        variant === "drawer"
          ? "fixed inset-y-0 left-auto right-0 z-50 m-0 h-dvh max-h-dvh w-full max-w-4xl overflow-x-hidden overflow-y-auto overscroll-contain rounded-none border-l border-border/80 bg-card p-0 text-foreground shadow-[var(--shadow-2xl)] focus:outline-none backdrop:bg-black/35 motion-dialog motion-dialog-drawer"
          : cn(
              // inset + margin auto centers without transform, so nested fixed overlays
              // (date picker) stay viewport-relative and the dialog does not jump.
              "fixed inset-0 z-50 m-auto h-fit max-h-[90dvh] w-[calc(100%-2rem)] overflow-x-hidden overflow-y-auto overscroll-contain rounded-[var(--modal-radius)] border border-border/80 bg-card p-0 text-foreground shadow-[var(--shadow-2xl)] focus:outline-none backdrop:bg-black/50 backdrop:backdrop-blur-sm motion-dialog",
              maxWidths[maxWidth],
            ),
      )}
    >
      <div className="p-5 sm:p-7">
        <div
          className={cn(
            "flex justify-between gap-2 border-b border-border/70",
            headerContent ? "items-center pb-3.5" : "items-start pb-4",
          )}
        >
          {headerContent ? (
            <div className="min-w-0 flex-1">
              {headerContent}
            </div>
          ) : (
            <div>
              <h2 id={titleId} className="text-lg font-semibold tracking-tight text-foreground">
                {title}
              </h2>
              {description && (
                <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
              )}
            </div>
          )}
          <div className="flex shrink-0 items-center gap-1.5">
            {headerActions}
            <button
              type="button"
              aria-label="Close dialog"
              onClick={onClose}
              className={cn(
                "grid shrink-0 place-items-center transition-colors",
                headerContent
                  ? "h-8 w-8 rounded-lg border border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
                  : "rounded-full bg-secondary p-2 text-muted-foreground transition-all duration-200 hover:scale-105 hover:bg-accent hover:text-foreground",
              )}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="mt-4">{children}</div>
      </div>
    </DialogTransition>
  );
}
