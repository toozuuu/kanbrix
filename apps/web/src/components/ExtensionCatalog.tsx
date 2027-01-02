import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { request } from "../lib/api/client";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";

export type LocalManifest = {
  api: 1;
  id: string;
  version: number;
  permissions: string[];
  kind: "widget" | "connector";
};
type Installed = { slug: string; manifest: LocalManifest; enabled: boolean; previous: LocalManifest | null };
type Activity = {
  id: number;
  created_at: string;
  action: string;
  slug: string;
  version: number;
  actor_id: string | null;
  status?: string;
  error_message?: string | null;
};
type SigningKey = { id: string; key_name: string; public_key_hex: string; created_at: string };
export function ExtensionCatalog({ workspace }: { workspace: string }) {
  const url = `/workspaces/${workspace}/extensions`;
  const query = useQuery({
    queryKey: [url],
    queryFn: () =>
      request<{ installed: Installed[]; catalog: LocalManifest[]; history: Activity[]; signing_keys?: SigningKey[] }>(
        url,
      ),
  });
  const [message, setMessage] = useState("");
  const [manifest, setManifest] = useState("");
  const [signatureHex, setSignatureHex] = useState("");
  const [keyName, setKeyName] = useState("");
  const [publicKeyHex, setPublicKeyHex] = useState("");
  const [approveExpansion, setApproveExpansion] = useState(false);
  const action = useMutation({
    mutationFn: async ({
      slug,
      action,
      raw,
      extra,
    }: {
      slug: string;
      action: string;
      raw?: string;
      extra?: Record<string, unknown>;
    }) => {
      const parsed = raw ? JSON.parse(raw) : undefined;
      return request(url, {
        method: "POST",
        body: JSON.stringify({
          slug: parsed?.id ?? slug,
          action,
          manifest: parsed,
          ...(raw && signatureHex.trim() ? { manifest_raw: raw, signature_hex: signatureHex.trim() } : {}),
          message,
          operation_id: crypto.randomUUID(),
          ...(approveExpansion ? { approve_permission_expansion: true } : {}),
          ...extra,
        }),
      });
    },
    onSuccess: () => {
      setKeyName("");
      setPublicKeyHex("");
      return query.refetch();
    },
  });
  return (
    <div className="space-y-3">
      <p>
        Only manifests matching this server’s built-in catalog are accepted. Install and rollback leave the extension
        disabled for review. Uninstall retains test receipts and activity. Each extension allows 60 runs per minute
        across this workspace.
      </p>
      {query.data?.catalog.map((m) => (
        <div key={`${m.id}:${m.version}`} className="flex flex-wrap gap-3 items-center">
          <strong>
            {m.id} v{m.version}
          </strong>{" "}
          {m.permissions.join(", ")}
          <Button size="xs" variant="outline" onClick={() => setManifest(JSON.stringify(m, null, 2))}>
            Inspect package
          </Button>
        </div>
      ))}
      <textarea
        aria-label="Offline package JSON"
        className="w-full font-mono p-2 bg-muted rounded"
        rows={6}
        value={manifest}
        placeholder="Paste an offline manifest or inspect a package"
        onChange={(e) => setManifest(e.target.value)}
      />
      <Input
        label="Ed25519 signature hex (required for custom signed offline packages)"
        value={signatureHex}
        onChange={(e) => setSignatureHex(e.target.value)}
      />
      <label className="block text-xs">
        <input
          type="checkbox"
          checked={approveExpansion}
          onChange={(e) => setApproveExpansion(e.target.checked)}
        />{" "}
        Approve permission expansion on upgrade (if newly requested)
      </label>
      <Button
        size="sm"
        disabled={!manifest || action.isPending}
        onClick={() => action.mutate({ slug: "", action: "install", raw: manifest })}
      >
        Verify and install
      </Button>
      {query.data?.installed.map((i) => (
        <article key={i.slug} className="space-y-2 border-t border-border py-3">
          <strong>
            {i.slug} v{i.manifest.version} · {i.enabled ? "Active" : "Disabled"} · {i.manifest.permissions.join(", ")}
          </strong>
          {i.slug === "local-notify" && i.enabled && (
            <Input
              label="Local test message"
              value={message}
              maxLength={500}
              onChange={(e) => setMessage(e.target.value)}
            />
          )}
          <div className="flex flex-wrap gap-2">
            {[...(i.enabled ? ["run", "disable"] : ["enable"]), ...(i.previous ? ["rollback"] : []), "uninstall"].map(
              (op) => (
                <Button
                  variant="outline"
                  size="sm"
                  key={op}
                  disabled={action.isPending}
                  className="capitalize"
                  onClick={() => action.mutate({ slug: i.slug, action: op })}
                >
                  {op}
                </Button>
              ),
            )}
          </div>
        </article>
      ))}
      {action.isSuccess && (
        <output className="block break-words">
          {action.data === true ? "Extension updated" : JSON.stringify(action.data)}
        </output>
      )}
      {(query.error || action.error) && <p role="alert">{query.error?.message ?? action.error?.message}</p>}
      <details>
        <summary>Trusted Ed25519 signing keys ({query.data?.signing_keys?.length ?? 0})</summary>
        <div className="mt-2 space-y-2 text-xs">
          {query.data?.signing_keys?.map((k) => (
            <p key={k.id} className="break-all">
              <strong>{k.key_name}</strong> · <code>{k.public_key_hex}</code>
            </p>
          ))}
          <div className="flex flex-wrap items-end gap-2">
            <Input label="Key name" value={keyName} onChange={(e) => setKeyName(e.target.value)} />
            <Input
              label="Ed25519 public key (64 hex chars)"
              value={publicKeyHex}
              onChange={(e) => setPublicKeyHex(e.target.value)}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!keyName.trim() || !publicKeyHex.trim() || action.isPending}
              onClick={() =>
                action.mutate({
                  slug: "",
                  action: "trust_key",
                  extra: { key_name: keyName.trim(), public_key_hex: publicKeyHex.trim() },
                })
              }
            >
              Trust key
            </Button>
          </div>
        </div>
      </details>
      <details>
        <summary>Recent extension activity</summary>
        <ol className="max-h-72 overflow-auto divide-y divide-border">
          {query.data?.history?.map((entry) => (
            <li className="py-2 text-sm" key={entry.id}>
              <strong>
                {entry.slug} v{entry.version} · {entry.action}
                {entry.status && entry.status !== "succeeded" ? ` · ${entry.status}` : ""}
              </strong>
              {entry.error_message && <p className="text-xs text-destructive">{entry.error_message}</p>}
              <p className="text-xs break-words">
                {new Date(entry.created_at).toLocaleString()} · {entry.actor_id ?? "Deleted account"}
              </p>
            </li>
          ))}
        </ol>
        {query.data?.history?.length === 0 && <p>No activity recorded.</p>}
      </details>
    </div>
  );
}
