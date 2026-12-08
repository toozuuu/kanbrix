import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { federationApi } from "../lib/api/git";
import { copyTextToClipboard } from "../lib/utils";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { useToast } from "./ui/Toast";

export function ScimTokensPanel({ workspaceId }: { workspaceId: string }) {
  const client = useQueryClient();
  const { toast } = useToast();
  const queryKey = ["workspace-scim-tokens", workspaceId];
  const { data: tokens = [], isLoading } = useQuery({
    queryKey,
    queryFn: () => federationApi.listScimTokens(workspaceId),
  });

  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const res = await federationApi.createScimToken(workspaceId, { name: name.trim() });
      setRevealedToken(res.token);
      setName("");
      await client.invalidateQueries({ queryKey });
      toast("SCIM 2.0 provisioning token created", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create SCIM token", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(tokenId: string) {
    try {
      await federationApi.deleteScimToken(workspaceId, tokenId);
      await client.invalidateQueries({ queryKey });
      toast("SCIM token revoked", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not revoke SCIM token", "error");
    }
  }

  const scimEndpoint = `${window.location.origin}/api/v1/scim/v2/Users`;

  return (
    <section className="rounded-xl border border-border/75 bg-card p-5 shadow-sm space-y-4">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
          Enterprise SCIM 2.0 Provisioning
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Connect Okta, Entra ID, or Keycloak SCIM 2.0 to automatically provision workspace members at{" "}
          <code className="rounded bg-secondary px-1.5 py-0.5">{scimEndpoint}</code>.
        </p>
      </div>

      <form onSubmit={(e) => void handleCreate(e)} className="flex flex-wrap items-end gap-2">
        <div className="min-w-[200px] flex-1">
          <Input
            label="Token label"
            placeholder="e.g. Okta Production SCIM"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>
        <Button type="submit" size="sm" isLoading={busy} className="gap-1.5">
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Generate SCIM token
        </Button>
      </form>

      {revealedToken && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs space-y-1.5">
          <p className="font-semibold text-emerald-800 dark:text-emerald-200">
            Copy this Bearer token now — it will not be displayed again:
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="break-all rounded bg-card px-2 py-1 font-mono text-foreground">
              {revealedToken}
            </code>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={async () => {
                if (await copyTextToClipboard(revealedToken)) {
                  toast("SCIM token copied", "success");
                }
              }}
              className="gap-1"
            >
              <Copy className="h-3 w-3" aria-hidden="true" />
              Copy
            </Button>
          </div>
        </div>
      )}

      {isLoading ? (
        <p className="text-xs text-muted-foreground">Loading SCIM tokens…</p>
      ) : tokens.length === 0 ? (
        <p className="text-xs text-muted-foreground">No SCIM provisioning tokens issued yet.</p>
      ) : (
        <ul className="divide-y divide-border/60 rounded-lg border border-border/70">
          {tokens.map((tok) => (
            <li key={tok.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
              <div>
                <span className="font-semibold text-foreground">{tok.name}</span>{" "}
                <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-muted-foreground">
                  {tok.token_prefix}…
                </code>
              </div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => void handleDelete(tok.id)}
                className="gap-1 text-destructive hover:bg-destructive/10"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
