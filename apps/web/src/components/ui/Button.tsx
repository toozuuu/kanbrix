import { type ButtonHTMLAttributes, forwardRef } from "react";
import { cn } from "../../lib/utils";
import { SpinnerArc } from "./ProjectSpinner";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "secondary" | "outline" | "ghost" | "destructive" | "success" | "warning";
  size?: "xs" | "sm" | "md" | "lg" | "xl" | "icon";
  isLoading?: boolean;
  fullWidth?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "md", isLoading, children, disabled, fullWidth, ...props }, ref) => {
    const variants = {
      default: "bg-primary text-primary-foreground shadow-sm hover:bg-primary-hover",
      secondary: "bg-secondary text-secondary-foreground border border-border/75 hover:bg-secondary/80",
      outline: "border border-input bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] hover:border-foreground/35 hover:bg-accent/70 text-foreground",
      ghost: "hover:bg-accent text-foreground hover:text-foreground",
      destructive: "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90",
      success: "bg-success text-success-foreground shadow-sm hover:bg-success/90",
      warning: "bg-warning text-warning-foreground shadow-sm hover:bg-warning/90",
    };

    const sizes = {
      xs: "h-7 px-2.5 text-xs font-medium",
      sm: "h-[var(--control-height)] px-3 text-sm font-medium",
      md: "h-[var(--control-height)] px-4 text-sm font-medium",
      lg: "h-11 px-6 text-sm font-medium",
      xl: "h-12 px-8 text-base font-semibold",
      icon: "h-[var(--control-height)] w-[var(--control-height)] p-0 flex items-center justify-center rounded-md",
    };

    return (
      <button
        ref={ref}
        aria-busy={isLoading || undefined}
        disabled={disabled || isLoading}
        className={cn(
          "ui-button inline-flex items-center justify-center font-semibold transition-all duration-150 active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none select-none cursor-pointer rounded-[var(--button-radius)]",
          variants[variant],
          sizes[size],
          fullWidth && "w-full",
          className
        )}
        {...props}
      >
        {isLoading && (
          <SpinnerArc className="me-2 size-4 shrink-0" />
        )}
        {children}
      </button>
    );
  }
);

Button.displayName = "Button";
