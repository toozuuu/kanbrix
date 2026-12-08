import { useEffect, useId, useState } from "react";
import { useTheme } from "../context/ThemeContext";

function resolveIsDark(theme: "dark" | "light" | "system"): boolean {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  if (typeof document !== "undefined" && document.documentElement.classList.contains("dark")) {
    return true;
  }
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)").matches
    : false;
}

export function MermaidDiagram({ chart }: { chart: string }) {
  const reactId = useId().replace(/:/g, "");
  const { theme } = useTheme();
  const isDark = resolveIsDark(theme);
  const [svg, setSvg] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let cancelled = false;
    const source = chart.trim();
    if (!source) {
      setSvg(undefined);
      setError(undefined);
      return;
    }

    void (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: isDark ? "dark" : "neutral",
          fontFamily: "inherit",
        });
        const { svg: rendered } = await mermaid.render(`mermaid-${reactId}-${Date.now()}`, source);
        if (!cancelled) {
          setSvg(rendered);
          setError(undefined);
        }
      } catch (err) {
        if (!cancelled) {
          setSvg(undefined);
          setError(err instanceof Error ? err.message : "Could not render Mermaid diagram");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [chart, reactId, isDark]);

  if (error) {
    return (
      <figure className="mermaid-diagram mermaid-diagram-error space-y-2 rounded-md border border-border/70 bg-secondary/30 p-3">
        <figcaption className="text-xs font-medium text-destructive">Mermaid diagram error</figcaption>
        <pre className="overflow-x-auto text-xs text-muted-foreground">{chart}</pre>
      </figure>
    );
  }

  if (!svg) {
    return (
      <div className="mermaid-diagram rounded-md border border-border/50 bg-secondary/20 px-3 py-6 text-center text-xs text-muted-foreground" role="status">
        Rendering diagram…
      </div>
    );
  }

  return (
    <figure
      className="mermaid-diagram my-3 overflow-x-auto rounded-md border border-border/50 bg-card p-3 [&_svg]:mx-auto [&_svg]:max-w-full"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: Mermaid renders with securityLevel=strict SVG output
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
