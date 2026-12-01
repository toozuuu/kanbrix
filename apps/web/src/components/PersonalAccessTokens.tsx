import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, ExternalLink, Plug } from "lucide-react";
import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import { ConfirmAction } from "./ui/ActionDialogs";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { useToast } from "./ui/Toast";

type TokenSummary = {
  id: string;
  name: string;
  token_prefix: string;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
  scopes: string[];
};

type CreatedToken = TokenSummary & { token: string };

function formatWhen(value: string | null | undefined) {
  if (!value) return "Never";
  try {
    return new Date(value).toLocaleString();
  } catch {
    return value;
  }
}

export function PersonalAccessTokens({ onOpenMcpConnect }: { onOpenMcpConnect: () => void }) {
  const { user } = useAuth();
  const client = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [expiresInDays, setExpiresInDays] = useState("90");
  const [writeScope, setWriteScope] = useState(true);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [revokeId, setRevokeId] = useState<string | null>(null);

  const tokensQuery = useQuery({
    queryKey: ["personal-access-tokens", user?.id],
    enabled: !!user,
    queryFn: () => api.auth.listTokens(),
  });

  async function createToken() {
    const trimmed = name.trim();
    if (!trimmed) {
      toast("Enter a token name", "error");
      return;
    }
    setBusy(true);
    try {
      const days = Number(expiresInDays);
      const token = await api.auth.createToken({
        name: trimmed,
        expires_in_days: Number.isFinite(days) ? days : 90,
        scopes: writeScope ? ["read", "write"] : ["read"],
      });
      setCreated({
        id: token.id,
        name: token.name,
        token: token.token,
        token_prefix: token.token_prefix,
        created_at: token.created_at,
        last_used_at: null,
        expires_at: token.expires_at,
        scopes: token.scopes,
      });
      setName("");
      await client.invalidateQueries({ queryKey: ["personal-access-tokens", user?.id] });
      toast("Personal access token created", "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not create token", "error");
    } finally {
      setBusy(false);
    }
  }

  async function revokeToken(id: string) {
    setRevokeId(null);
    setBusy(true);
    try {
      await api.auth.revokeToken(id);
      if (created?.id === id) setCreated(null);
      await client.invalidateQueries({ queryKey: ["personal-access-tokens", user?.id] });
      toast("Token revoked", "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not revoke token", "error");
    } finally {
      setBusy(false);
    }
  }

  const tokens = (tokensQuery.data ?? []) as TokenSummary[];

  return (
    <section className="rounded-xl border border-border/70 bg-card shadow-[var(--shadow-sm)]">
      {revokeId && (
        <ConfirmAction
          title="Revoke personal access token?"
          description="Assistants and scripts using this token will lose access immediately."
          action="Revoke token"
          onCancel={() => setRevokeId(null)}
          onConfirm={() => revokeToken(revokeId)}
        />
      )}
      <div className="border-b border-border/60 px-4 py-3">
        <h2 className="text-sm font-semibold">Personal access tokens</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Create a token for the Kanbrix MCP connector or API clients. The raw token is shown only once.
        </p>
      </div>
      <div className="space-y-4 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="min-w-0 flex-1 space-y-1 text-sm">
            <span>Token name</span>
            <Input
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Cursor MCP"
              maxLength={100}
              disabled={busy}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span>Expires (days)</span>
            <Input
              value={expiresInDays}
              onChange={e => setExpiresInDays(e.target.value)}
              placeholder="90 (0 = never)"
              disabled={busy}
            />
          </label>
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input
              type="checkbox"
              checked={writeScope}
              onChange={e => setWriteScope(e.target.checked)}
              disabled={busy}
            />
            Write access
          </label>
          <Button type="button" size="sm" isLoading={busy} onClick={createToken}>
            Create token
          </Button>
        </div>

        {created && (
          <label className="block space-y-1 text-sm">
            <span>Copy this personal access token now</span>
            <Input
              readOnly
              value={created.token}
              onFocus={e => e.target.select()}
              className="font-mono text-xs"
            />
            <span className="block text-xs text-muted-foreground">
              Save it privately now. Kanbrix shows it only once.
            </span>
          </label>
        )}

        <details className="group rounded-lg border border-border/70 bg-secondary/20">
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
            <Plug className="size-4 shrink-0 text-primary" aria-hidden="true" />
            Configure MCP
            <ChevronRight className="ml-auto size-4 shrink-0 text-muted-foreground group-open:rotate-90" aria-hidden="true" />
          </summary>
          <div className="grid gap-4 border-t border-border/60 px-3 py-3 text-sm xl:grid-cols-2">
            <div className="space-y-2">
              <h3 className="font-semibold">Cursor, Copilot, and Claude Code</h3>
              <p className="text-muted-foreground">
                Use the local stdio connector. Store the token as <code>KANBRIX_TOKEN</code> in a private environment file.
              </p>
              <Button type="button" size="sm" variant="outline" aria-haspopup="dialog" onClick={onOpenMcpConnect}>
                Open local MCP setup
              </Button>
            </div>
            <div className="space-y-2">
              <h3 className="font-semibold">HTTPS MCP with OAuth (any cloud)</h3>
              <p className="text-muted-foreground">
                On any VPS or cloud host, deploy the connector at <code>/mcp</code> on this board. Remote assistants
                (ChatGPT and other HTTPS MCP clients) use{" "}
                <code>{`${window.location.origin}/mcp`}</code> with <strong>OAuth</strong>. Auth0 API audience must match
                that URL. Cursor, Copilot, and Claude Code can keep using the local stdio connector against the same board.
              </p>
              <p className="text-muted-foreground">
                Keep each user’s Kanbrix token in the server’s Auth0 <code>sub</code> bindings file.
              </p>
              <a
                href="https://github.com/toozuuu/kanbrix/blob/main/docs/MCP-OAUTH-HTTPS.md"
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-8 items-center gap-1.5 rounded px-0.5 font-medium text-primary underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
              >
                HTTPS OAuth guide
                <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
              </a>
            </div>
          </div>
        </details>

        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Active tokens
          </h3>
          {tokensQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading tokens…</p>
          ) : tokens.length === 0 ? (
            <p className="text-sm text-muted-foreground">No active tokens yet.</p>
          ) : (
            <ul className="divide-y divide-border/60 rounded-lg border border-border/60">
              {tokens.map(token => (
                <li
                  key={token.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm"
                >
                  <div className="min-w-0">
                    <div className="font-medium">{token.name}</div>
                    <div className="text-xs text-muted-foreground">
                      <code>{token.token_prefix}…</code>
                      {" · "}{(token.scopes ?? ["read", "write"]).join(", ")}
                      {" · "}Expires {formatWhen(token.expires_at)}
                      {" · "}Created {formatWhen(token.created_at)}
                      {" · "}Last used {formatWhen(token.last_used_at)}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setRevokeId(token.id)}
                  >
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
