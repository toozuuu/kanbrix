import { type TextareaHTMLAttributes, forwardRef, useId } from "react";
import { cn } from "../../lib/utils";

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
  helperText?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, label, error, helperText, id, ...props }, ref) => {
    const generatedId = useId();
    const textareaId = id || generatedId;

    return (
      <div className="w-full space-y-1.5">
        {label && (
          <label htmlFor={textareaId} className="block text-xs font-semibold text-foreground tracking-wide mb-0.5">
            {label}
          </label>
        )}
        <textarea
          id={textareaId}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || helperText ? textareaId + "-hint" : undefined}
          ref={ref}
          className={cn(
            "flex w-full rounded-[var(--input-radius)] border bg-card px-3 py-2 text-sm font-normal text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.04)]",
            "placeholder:text-muted-foreground/75",
            "transition-[border-color,box-shadow,background-color] duration-150",
            "disabled:cursor-not-allowed disabled:opacity-55 disabled:bg-secondary/70",
            error
              ? "border-destructive focus-visible:border-destructive"
              : "border-input hover:border-foreground/35",
            "resize-y",
            className
          )}
          {...props}
        />
        {error ? (
          <p id={textareaId + "-hint"} className="motion-feedback text-xs text-destructive font-medium">{error}</p>
        ) : helperText ? (
          <p id={textareaId + "-hint"} className="text-xs text-muted-foreground">{helperText}</p>
        ) : null}
      </div>
    );
  }
);

Textarea.displayName = "Textarea";