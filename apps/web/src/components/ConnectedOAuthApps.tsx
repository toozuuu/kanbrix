import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Plug, Trash2 } from "lucide-react";
import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import { copyTextToClipboard } from "../lib/utils";
import { ConfirmAction } from "./ui/ActionDialogs";
import { Button } from "./ui/Button";
import { useToast } from "./ui/Toast";

type ConnectedApp = {
  client_id: string;
  client_name: string;
  client_uri: string | null;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
};

function formatWhen(value: string | null | undefined) {
  if (!value) return "Never";
  try {
    return new Date(value).toLocaleString();
  } catch {
    return value;
  }
}

export function ConnectedOAuthApps() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [revokeTarget, setRevokeTarget] = useState<ConnectedApp | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const mcpUrl = `${window.location.origin}/mcp`;

  const appsQuery = useQuery({
    queryKey: ["connected-oauth-apps", user?.id],
    enabled: !!user,
    queryFn: () => api.auth.listConnectedOAuthApps(),
  });

  async function copyMcpUrl() {
    if (await copyTextToClipboard(mcpUrl)) {
      setCopied(true);
      toast("MCP server URL copied", "success");
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      toast("Could not copy MCP URL", "error");
    }
  }

  async function revokeApp(app: ConnectedApp) {
    setRevokeTarget(null);
    setBusy(true);
    try {
      await api.auth.revokeConnectedOAuthApp(app.client_id);
      await queryClient.invalidateQueries({ queryKey: ["connected-oauth-apps", user?.id] });
      toast(`Disconnected ${app.client_name}`, "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not disconnect application", "error");
    } finally {
      setBusy(false);
    }
  }

  const apps = (appsQuery.data ?? []) as ConnectedApp[];

  return (
    <section className="rounded-xl border border-border bg-card p-5 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Plug className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-semibold text-foreground">Connected AI apps (MCP OAuth)</h3>
          </div>
          <p className="text-xs text-muted-foreground">
            Connect ChatGPT, Claude, Cursor, or any OAuth-compatible MCP client to your Kanbrix workspaces.
          </p>
        </div>
      </div>

      <div className="rounded-lg border border-border/80 bg-muted/30 p-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Remote MCP Server URL
          </p>
          <code className="block truncate text-xs font-mono text-foreground mt-0.5">{mcpUrl}</code>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => void copyMcpUrl()}>
          {copied ? <Check className="h-3.5 w-3.5 mr-1.5" /> : <Copy className="h-3.5 w-3.5 mr-1.5" />}
          {copied ? "Copied" : "Copy URL"}
        </Button>
      </div>

      {appsQuery.isLoading ? (
        <p className="text-xs text-muted-foreground">Loading connected applications…</p>
      ) : apps.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No AI applications are currently connected. Add the MCP Server URL above in ChatGPT, Claude, or Cursor and sign in when prompted.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {apps.map((app) => (
            <li
              key={app.client_id}
              className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="space-y-0.5 min-w-0">
                <p className="text-sm font-medium text-foreground truncate">{app.client_name}</p>
                <p className="text-xs text-muted-foreground">
                  Scopes: <span className="font-mono">{app.scopes.join(", ")}</span> · Connected{" "}
                  {formatWhen(app.created_at)} · Last used {formatWhen(app.last_used_at)}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setRevokeTarget(app)}
              >
                <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                Disconnect
              </Button>
            </li>
          ))}
        </ul>
      )}

      {revokeTarget && (
        <ConfirmAction
          title="Disconnect AI application?"
          description={`Revoke all OAuth tokens for "${revokeTarget.client_name}"? It will immediately lose access to your Kanbrix workspaces until re-authorized.`}
          action="Disconnect"
          onCancel={() => setRevokeTarget(null)}
          onConfirm={() => void revokeApp(revokeTarget)}
        />
      )}
    </section>
  );
}
