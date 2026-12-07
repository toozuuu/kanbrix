import { useEffect, useState } from "react";
import { cn, getInitials } from "../../lib/utils";

export interface AvatarProps {
  name: string;
  src?: string | null;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}

function useDisplaySrc(src?: string | null) {
  const normalizedSrc = src?.trim() || null;
  const [displaySrc, setDisplaySrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!normalizedSrc) {
      setDisplaySrc(null);
      return;
    }

    if (!normalizedSrc.startsWith("/api/")) {
      setDisplaySrc(normalizedSrc);
      return;
    }

    let cancelled = false;
    let created: string | null = null;
    setDisplaySrc(null);

    fetch(normalizedSrc, { credentials: "include" })
      .then(async response => {
        const contentType = response.headers.get("content-type") ?? "";
        if (!response.ok || (contentType && !contentType.startsWith("image/"))) {
          throw new Error("avatar unavailable");
        }
        const blob = await response.blob();
        if (blob.size === 0) throw new Error("avatar empty");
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
  }, [normalizedSrc]);

  return { displaySrc, failed, setFailed };
}

export function Avatar({ name, src, size = "md", className }: AvatarProps) {
  const { displaySrc, failed, setFailed } = useDisplaySrc(src);
  const sizes = {
    xs: "h-5 w-5 text-[9px]",
    sm: "h-6 w-6 text-[10px]",
    md: "h-8 w-8 text-xs",
    lg: "h-10 w-10 text-sm",
  };

  if (displaySrc && !failed) {
    return (
      <img
        src={displaySrc}
        alt={name}
        title={name}
        onError={() => setFailed(true)}
        className={cn(
          "block aspect-square shrink-0 overflow-hidden rounded-full bg-card object-cover border border-border transition-all duration-200",
          sizes[size],
          className,
        )}
      />
    );
  }

  return (
    <div
      className={cn(
        "flex aspect-square shrink-0 items-center justify-center overflow-hidden rounded-full bg-card bg-[linear-gradient(hsl(var(--primary)/0.14),hsl(var(--primary)/0.14))] text-primary font-semibold leading-none tracking-tight border border-border select-none",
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
