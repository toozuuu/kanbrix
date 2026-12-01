import { Bot, Copy, ExternalLink, Terminal } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { useToast } from "../ui/Toast";

interface McpConnectModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const CURSOR_SNIPPET = `{
  "mcpServers": {
    "kanbrix-engineering": {
      "type": "stdio",
      "command": "node",
      "args": [
        "--env-file=/absolute/path/kanbrix.env",
        "/absolute/path/kanbrix/apps/mcp/dist/server.js"
      ],
      "env": { "KANBRIX_WORKSPACE": "engineering" }
    },
    "kanbrix-ops": {
      "type": "stdio",
      "command": "node",
      "args": [
        "--env-file=/absolute/path/kanbrix.env",
        "/absolute/path/kanbrix/apps/mcp/dist/server.js"
      ],
      "env": { "KANBRIX_WORKSPACE": "ops" }
    }
  }
}`;

export function McpConnectModal({ isOpen, onClose }: McpConnectModalProps) {
  const { toast } = useToast();
  const [tab, setTab] = useState<"cursor" | "copilot" | "claude">("cursor");
  const envSnippet = `KANBRIX_URL=${window.location.origin}
KANBRIX_TOKEN=kbx_pat_your-token-here`;

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${label} copied`, "success");
    } catch {
      toast("Could not copy to clipboard", "error");
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Connect an AI assistant"
      description="Use the local MCP connector so Cursor, Copilot, or Claude Code can work with this workspace."
      maxWidth="2xl"
    >
      <div className="space-y-4">
        <ol className="space-y-3 text-sm">
          <li className="rounded-lg border border-border/70 bg-secondary/20 p-3">
            <div className="mb-1 flex items-center gap-2 font-semibold">
              <Bot className="h-4 w-4 text-primary" aria-hidden="true" />
              1. Create a personal access token
            </div>
            <p className="text-muted-foreground">
              Prefer a dedicated bot user invited as <strong>Member</strong> (create/update tickets) or{" "}
              <strong>Viewer</strong> (read-only). In <strong>Settings → Personal</strong>, create a personal
              access token and copy it once.
            </p>
          </li>
          <li className="rounded-lg border border-border/70 bg-secondary/20 p-3">
            <div className="mb-1 flex items-center gap-2 font-semibold">
              <Terminal className="h-4 w-4 text-primary" aria-hidden="true" />
              2. Build the connector
            </div>
            <pre className="mt-2 overflow-x-auto rounded-md border border-border/60 bg-card px-3 py-2 font-mono text-xs">
{`cd apps/mcp
npm ci
npm run build`}
            </pre>
          </li>
          <li className="rounded-lg border border-border/70 bg-secondary/20 p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-semibold">
              <span>3. Create a local env file</span>
              <Button
                type="button"
                size="xs"
                variant="secondary"
                className="gap-1"
                onClick={() => void copy(envSnippet, "Env template")}
              >
                <Copy className="h-3 w-3" aria-hidden="true" />
                Copy
              </Button>
            </div>
            <pre className="overflow-x-auto rounded-md border border-border/60 bg-card px-3 py-2 font-mono text-xs whitespace-pre-wrap">
              {envSnippet}
            </pre>
          </li>
        </ol>

        <div className="space-y-2">
          <p className="text-sm font-semibold">4. Connect your assistant</p>
          <div className="inline-flex rounded-lg border border-border/70 bg-secondary/40 p-0.5" role="tablist" aria-label="Assistant setup">
            {(
              [
                ["cursor", "Cursor"],
                ["copilot", "Copilot"],
                ["claude", "Claude Code"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={
                  tab === id
                    ? "rounded-md bg-card px-2.5 py-1.5 text-xs font-semibold shadow-sm"
                    : "rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                }
              >
                {label}
              </button>
            ))}
          </div>

          {tab === "cursor" && (
            <div className="space-y-2 rounded-lg border border-border/70 p-3">
              <p className="text-sm text-muted-foreground">
                Add this to <code className="rounded bg-muted px-1">~/.cursor/mcp.json</code>. Share one env file for URL/token; set{" "}
                <code className="rounded bg-muted px-1">KANBRIX_WORKSPACE</code> per entry.
              </p>
              <div className="flex justify-end">
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  className="gap-1"
                  onClick={() => void copy(CURSOR_SNIPPET, "Cursor config")}
                >
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  Copy config
                </Button>
              </div>
              <pre className="overflow-x-auto rounded-md border border-border/60 bg-card px-3 py-2 font-mono text-xs whitespace-pre">
                {CURSOR_SNIPPET}
              </pre>
            </div>
          )}

          {tab === "copilot" && (
            <div className="space-y-2 rounded-lg border border-border/70 p-3 text-sm text-muted-foreground">
              <p>
                In VS Code, run <strong>MCP: Add Server</strong>, choose <strong>Command (stdio)</strong>, then use:
              </p>
              <pre className="overflow-x-auto rounded-md border border-border/60 bg-card px-3 py-2 font-mono text-xs text-foreground whitespace-pre-wrap">
{`node "--env-file=/absolute/path/kanbrix.env" "/absolute/path/kanbrix/apps/mcp/dist/server.js"`}
              </pre>
              <p>
                Add one server per workspace, name it after the workspace, set{" "}
                <code className="rounded bg-muted px-1">KANBRIX_WORKSPACE</code> in that server&apos;s env, and save to Copilot Global.
              </p>
            </div>
          )}

          {tab === "claude" && (
            <div className="space-y-2 rounded-lg border border-border/70 p-3 text-sm text-muted-foreground">
              <p>Register one server per workspace (shared env file, workspace via <code className="rounded bg-muted px-1">--env</code>):</p>
              <pre className="overflow-x-auto rounded-md border border-border/60 bg-card px-3 py-2 font-mono text-xs text-foreground whitespace-pre-wrap">
{`claude mcp add --transport stdio --scope user kanbrix-engineering --env KANBRIX_WORKSPACE=engineering -- node "--env-file=/absolute/path/kanbrix.env" "/absolute/path/kanbrix/apps/mcp/dist/server.js"
claude mcp add --transport stdio --scope user kanbrix-ops --env KANBRIX_WORKSPACE=ops -- node "--env-file=/absolute/path/kanbrix.env" "/absolute/path/kanbrix/apps/mcp/dist/server.js"`}
              </pre>
              <p>Then run <code className="rounded bg-muted px-1">claude mcp list</code> to confirm.</p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
          <a
            href="https://github.com/toozuuu/kanbrix/blob/main/docs/MCP.md"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
          >
            Full MCP guide
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
          <Button type="button" size="sm" variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
}
