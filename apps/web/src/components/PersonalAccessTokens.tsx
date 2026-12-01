import { useQuery, useQueryClient } from "@tanstack/react-query";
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

export function PersonalAccessTokens() {
  const { user } = useAuth();
  const client = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState("");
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
      const token = await api.auth.createToken({ name: trimmed });
      setCreated({
        id: token.id,
        name: token.name,
        token: token.token,
        token_prefix: token.token_prefix,
        created_at: token.created_at,
        last_used_at: null,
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
          <Button type="button" size="sm" isLoading={busy} onClick={createToken}>
            Create token
          </Button>
        </div>

        {created && (
          <label className="block space-y-1 text-sm">
            <span>Copy this bearer token now</span>
            <Input
              readOnly
              value={created.token}
              onFocus={e => e.target.select()}
              className="font-mono text-xs"
            />
            <span className="block text-xs text-muted-foreground">
              Store it in your local `kanbrix.env` as `KANBRIX_TOKEN`. It will not be shown again.
            </span>
          </label>
        )}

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
