import { useEffect, useState } from "react";
import { cn, getInitials } from "../../lib/utils";

export interface AvatarProps {
  name: string;
  src?: string | null;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}

function useDisplaySrc(src?: string | null) {
  const [displaySrc, setDisplaySrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!src) {
      setDisplaySrc(null);
      return;
    }

    if (!src.startsWith("/api/")) {
      setDisplaySrc(src);
      return;
    }

    let cancelled = false;
    let created: string | null = null;
    setDisplaySrc(null);

    fetch(src, { credentials: "include" })
      .then(async response => {
        if (!response.ok) throw new Error("avatar unavailable");
        const blob = await response.blob();
        created = URL.createObjectURL(blob);
        if (!cancelled) setDisplaySrc(created);
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true);
          setDisplaySrc(null);
        }
      });

    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [src]);

  return { displaySrc, failed, setFailed };
}

export function Avatar({ name, src, size = "md", className }: AvatarProps) {
  const { displaySrc, failed, setFailed } = useDisplaySrc(src);
  const sizes = {
    xs: "h-6 w-6 text-xs",
    sm: "h-6 w-6 text-xs",
    md: "h-8 w-8 text-xs",
    lg: "h-10 w-10 text-sm",
  };

  if (displaySrc && !failed) {
    return (
      <img
        src={displaySrc}
        alt={name}
        onError={() => setFailed(true)}
        className={cn(
          "shrink-0 rounded-full object-cover border border-border transition-all duration-200",
          sizes[size],
          className,
        )}
      />
    );
  }

  return (
    <div
      className={cn(
        "flex items-center justify-center rounded-full bg-primary/10 text-primary font-semibold border border-border select-none",
        "transition-all duration-200",
        sizes[size],
        className,
      )}
      title={name}
    >
      {getInitials(name)}
    </div>
  );
}
