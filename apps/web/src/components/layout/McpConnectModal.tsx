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

const assistants = ["Cursor", "GitHub Copilot", "Claude Code", "HTTPS / ChatGPT"] as const;
const guideUrl = "https://github.com/toozuuu/kanbrix/blob/main/docs/MCP.md";
const oauthGuideUrl = "https://github.com/toozuuu/kanbrix/blob/main/docs/MCP-OAUTH-HTTPS.md";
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
  const boardOrigin = window.location.origin;
  const mcpUrl = `${boardOrigin}/mcp`;
  const envSnippet = `KANBRIX_URL=${boardOrigin}
KANBRIX_WORKSPACE=${workspace}
KANBRIX_TOKEN=kbx_pat_your-token-here`;
  const mcpOauthEnvSnippet = `KANBRIX_URL=${boardOrigin}
KANBRIX_WORKSPACE=${workspace}
KANBRIX_MCP_URL=${mcpUrl}
KANBRIX_OAUTH_ISSUER=https://YOUR_TENANT.auth0.com/
KANBRIX_OAUTH_JWKS_URL=https://YOUR_TENANT.auth0.com/.well-known/jwks.json
KANBRIX_OAUTH_BINDINGS_FILE=/etc/kanbrix-mcp/oauth-bindings.json
KANBRIX_MCP_HOST_PORT=8081`;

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
        <fieldset className="m-0 flex flex-wrap gap-1 border-0 p-0" aria-label="Assistant setup">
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
        </fieldset>

        {assistant === "HTTPS / ChatGPT" ? (
          <ol className="list-decimal space-y-3 pl-5 text-sm text-muted-foreground">
            <li>
              Deploy on <strong>any cloud or VPS</strong> that already hosts this board. In <strong>Auth0</strong>,
              create an API whose identifier (audience) is exactly{" "}
              <code className="text-foreground">{mcpUrl}</code>, with scopes{" "}
              <code className="text-foreground">kanbrix.read</code> and{" "}
              <code className="text-foreground">kanbrix.write</code>. Create a Regular Web Application
              with Authorization Code + PKCE.
            </li>
            <li>
              On the production host, map each Auth0 user <code className="text-foreground">sub</code> to a
              Kanbrix personal access token in{" "}
              <code className="text-foreground">/etc/kanbrix-mcp/oauth-bindings.json</code> (uid{" "}
              <code className="text-foreground">65534</code>, mode <code className="text-foreground">400</code>).
              Deploy with <code className="text-foreground">./deploy/install-mcp-oauth.sh</code> and route{" "}
              <code className="text-foreground">/mcp</code> on this board host to{" "}
              <code className="text-foreground">127.0.0.1:8081</code>.
            </li>
            <li className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-foreground">Server env template</span>
                <Button type="button" size="xs" variant="outline" className="gap-1" onClick={() => void copy(mcpOauthEnvSnippet, "MCP OAuth env")}>
                  <Copy className="size-3" aria-hidden="true" />
                  Copy env
                </Button>
              </div>
              <pre className="overflow-x-auto rounded-md border border-border/60 bg-secondary/20 px-3 py-2 font-mono text-xs text-foreground">
                {mcpOauthEnvSnippet}
              </pre>
            </li>
            <li>
              <strong>ChatGPT:</strong> Plugins → Add custom MCP server → Server URL{" "}
              <code className="text-foreground">{mcpUrl}</code> → OAuth.
              Other remote MCP clients can use the same URL when they support HTTPS + OAuth.
              Cursor, Copilot, and Claude Code can keep using the local stdio tabs instead.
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
              <p className="text-muted-foreground">Install Node.js 24 or later and run these commands from the Kanbrix checkout on your machine (the board on this domain stays as-is).</p>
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
            href={assistant === "HTTPS / ChatGPT" ? oauthGuideUrl : guideUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline underline-offset-2"
          >
            {assistant === "HTTPS / ChatGPT" ? "HTTPS OAuth guide" : "Full MCP guide"}
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
          <Button type="button" size="sm" variant="outline" onClick={onClose}>Close</Button>
        </div>
      </div>
    </Modal>
  );
}
