import { Copy, ExternalLink } from "lucide-react";
import { useState } from "react";
import { useWorkspace } from "../../context/WorkspaceContext";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { useToast } from "../ui/Toast";

interface McpConnectModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const assistants = ["Cursor", "GitHub Copilot", "Claude Code", "ChatGPT"] as const;
const guideUrl = "https://github.com/toozuuu/kanbrix/blob/main/docs/MCP.md";
const envArg = "--env-file=/absolute/path/kanbrix.env";
const serverPath = "/absolute/path/kanbrix/apps/mcp/dist/server.js";
const nodeCommand = `node "${envArg}" "${serverPath}"`;
const localConfigs = {
  Cursor: JSON.stringify({
    mcpServers: { kanbrix: { type: "stdio", command: "node", args: [envArg, serverPath] } },
  }, null, 2),
  "GitHub Copilot": nodeCommand,
  "Claude Code": `claude mcp add --transport stdio --scope user kanbrix -- ${nodeCommand}`,
};

export function McpConnectModal({ isOpen, onClose }: McpConnectModalProps) {
  const { toast } = useToast();
  const { currentWorkspace } = useWorkspace();
  const [assistant, setAssistant] = useState<(typeof assistants)[number]>("Cursor");
  const workspace = currentWorkspace?.slug || currentWorkspace?.id || "your-workspace-slug";
  const envSnippet = `KANBRIX_URL=${window.location.origin}
KANBRIX_WORKSPACE=${workspace}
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
      description="Choose an assistant to see how to connect it to Kanbrix."
      maxWidth="2xl"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Assistant setup">
          {assistants.map(name => (
            <Button
              key={name}
              type="button"
              size="sm"
              variant={assistant === name ? "default" : "outline"}
              aria-pressed={assistant === name}
              onClick={() => setAssistant(name)}
            >
              {name}
            </Button>
          ))}
        </div>

        {assistant === "ChatGPT" ? (
          <ol className="list-decimal space-y-3 pl-5 text-sm text-muted-foreground">
            <li>
              Ask your Kanbrix operator for the public HTTPS MCP URL. It should end in <code>/mcp</code>.
              The connector must already be deployed with an OAuth provider.
            </li>
            <li>
              In ChatGPT, open <strong>Plugins</strong> and choose <strong>Add custom MCP server</strong>.
              Under <strong>Connection</strong>, select <strong>Server URL</strong> and enter the HTTPS address.
              Set <strong>Authentication</strong> to <strong>OAuth</strong>.
            </li>
            <li>
              Create the plugin and sign in with the OAuth account linked to your Kanbrix account.
              Your Kanbrix personal access token stays in the connector’s private account mappings.
            </li>
          </ol>
        ) : (
          <ol className="list-decimal space-y-4 pl-5 text-sm">
            <li className="space-y-1">
              <p className="font-semibold">Create a personal access token</p>
              <p className="text-muted-foreground">
                Open <strong>Settings → Personal → Personal access tokens</strong> and copy the token when you create it.
                Use a <strong>Viewer</strong> account for read-only access or a <strong>Member</strong> account to make changes.
              </p>
            </li>
            <li className="space-y-1">
              <p className="font-semibold">Build the connector</p>
              <p className="text-muted-foreground">Install Node.js 24 or later and run these commands from the Kanbrix checkout.</p>
              <pre className="overflow-x-auto rounded-md border border-border/60 bg-secondary/20 px-3 py-2 font-mono text-xs">
{`cd apps/mcp
npm ci
npm run build`}
              </pre>
            </li>
            <li className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">Save a private environment file</p>
                <Button type="button" size="xs" variant="outline" className="gap-1" onClick={() => void copy(envSnippet, "Env template")}>
                  <Copy className="size-3" aria-hidden="true" />
                  Copy env template
                </Button>
              </div>
              <p className="text-muted-foreground">
                Save this as <code>kanbrix.env</code> outside shared repositories. Replace the token placeholder with your token.
              </p>
              <pre className="overflow-x-auto rounded-md border border-border/60 bg-secondary/20 px-3 py-2 font-mono text-xs">
                {envSnippet}
              </pre>
            </li>
            <li className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">Add Kanbrix to {assistant}</p>
                <Button type="button" size="xs" variant="outline" className="gap-1" onClick={() => void copy(localConfigs[assistant], "MCP configuration")}>
                  <Copy className="size-3" aria-hidden="true" />
                  {assistant === "Cursor" ? "Copy config" : "Copy command"}
                </Button>
              </div>
              <p className="text-muted-foreground">
                {assistant === "Cursor"
                  ? <>Merge this entry into <code>~/.cursor/mcp.json</code>.</>
                  : assistant === "GitHub Copilot"
                    ? <>In VS Code, run <strong>MCP: Add Server</strong>, select <strong>Command (stdio)</strong>, and save it under your user configuration.</>
                    : <>Run this command in your terminal, then use <code>claude mcp list</code> to confirm.</>}
                {" "}Replace the example paths with your absolute paths.
              </p>
              <pre className="overflow-x-auto rounded-md border border-border/60 bg-secondary/20 px-3 py-2 font-mono text-xs">
                {localConfigs[assistant]}
              </pre>
            </li>
          </ol>
        )}

        <p className="text-sm text-muted-foreground">To verify the connection, ask “List my Kanbrix projects.”</p>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
          <a
            href={assistant === "ChatGPT" ? `${guideUrl}#connect-chatgpt-over-https-with-oauth` : guideUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline underline-offset-2"
          >
            {assistant === "ChatGPT" ? "OAuth deployment guide" : "Full MCP guide"}
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
          <Button type="button" size="sm" variant="outline" onClick={onClose}>Close</Button>
        </div>
      </div>
    </Modal>
  );
}
