import React, { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/utils";
import { X } from "lucide-react";

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLDialogElement>;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidth?: "sm" | "md" | "lg" | "xl" | "2xl" | "issue";
}

export function Modal({
  isOpen,
  onClose,
  onKeyDown,
  title,
  description,
  children,
  maxWidth = "md",
}: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!isOpen || !element) return;
    if (!element.open) element.showModal();
    return () => {
      if (element.open) element.close();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const maxWidths = {
    sm: "max-w-sm",
    md: "max-w-md",
    lg: "max-w-lg",
    xl: "max-w-xl",
    "2xl": "max-w-2xl",
    issue: "max-w-screen-xl",
  };

  return createPortal(
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (event.currentTarget.querySelector("[data-datefield-picker]")) return;
        onClose();
      }}
      onClick={(event) => {
        if (event.currentTarget.querySelector("[data-datefield-picker]")) return;
        if (event.target === event.currentTarget) onClose();
      }}
      className={cn(
        "fixed left-1/2 top-1/2 z-50 m-0 max-h-[90dvh] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[var(--modal-radius)] border border-border/80 bg-card text-foreground shadow-[var(--shadow-2xl)] focus:outline-none backdrop:bg-black/50 backdrop:backdrop-blur-sm motion-dialog",
        maxWidths[maxWidth],
      )}
    >
      <div className="p-5 sm:p-7">
        <div className="flex items-start justify-between border-b border-border/70 pb-4">
          <div>
            <h2 id={titleId} className="text-lg font-semibold tracking-tight text-foreground">
              {title}
            </h2>
            {description && (
              <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
            )}
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="rounded-full bg-secondary p-2 text-muted-foreground transition-all duration-200 hover:scale-105 hover:bg-accent hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4">{children}</div>
      </div>
    </dialog>,
    document.body,
  );
}
