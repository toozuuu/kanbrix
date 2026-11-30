import { ButtonHTMLAttributes, forwardRef } from "react";
import { cn } from "../../lib/utils";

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
      secondary: "bg-secondary text-secondary-foreground border border-border/50 hover:bg-secondary/80",
      outline: "border border-border bg-card shadow-sm hover:bg-accent text-foreground",
      ghost: "hover:bg-accent text-foreground hover:text-foreground",
      destructive: "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90",
      success: "bg-success text-success-foreground shadow-sm hover:bg-success/90",
      warning: "bg-warning text-warning-foreground shadow-sm hover:bg-warning/90",
    };

    const sizes = {
      xs: "h-7 px-2.5 text-xs font-medium",
      sm: "h-[var(--control-height)] px-3 text-sm font-medium",
      md: "h-[var(--control-height)] px-4 text-sm font-semibold",
      lg: "h-11 px-6 text-sm font-semibold",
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
          <span aria-hidden="true" className="project-loader-mark me-2 size-4">
            <span className="project-loader-orbit" />
          </span>
        )}
        {children}
      </button>
    );
  }
);

Button.displayName = "Button";
