import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { sshKeysApi, type UserSshKey } from "../lib/api/git";
import { copyTextToClipboard } from "../lib/utils";
import { Button } from "./ui/Button";
import { ConfirmModal } from "./ui/ConfirmModal";
import { Input } from "./ui/Input";
import { useToast } from "./ui/Toast";

export function SshKeysPanel({ userId }: { userId: string }) {
  const client = useQueryClient();
  const { toast } = useToast();
  const queryKey = ["auth-ssh-keys", userId];
  const { data: keys = [], isLoading } = useQuery({
    queryKey,
    queryFn: () => sshKeysApi.list(),
  });

  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [publicKey, setPublicKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<UserSshKey | null>(null);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !publicKey.trim() || busy) return;
    setBusy(true);
    try {
      await sshKeysApi.create({ title: title.trim(), public_key: publicKey.trim() });
      setTitle("");
      setPublicKey("");
      setShowForm(false);
      await client.invalidateQueries({ queryKey });
      toast("SSH key added", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not add SSH key", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    try {
      await sshKeysApi.remove(deleteTarget.id);
      setDeleteTarget(null);
      await client.invalidateQueries({ queryKey });
      toast("SSH key removed", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not remove SSH key", "error");
    }
  }

  async function copyFingerprint(fp: string) {
    if (await copyTextToClipboard(fp)) {
      toast("Fingerprint copied", "success");
    } else {
      toast("Could not copy to clipboard", "error");
    }
  }

  return (
    <section className="rounded-xl border border-border/70 bg-card shadow-[var(--shadow-sm)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-5 py-3.5">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
            SSH Public Keys
          </h2>
          <p className="text-xs text-muted-foreground">
            Register OpenSSH keys (ED25519, RSA, ECDSA) for Git authentication and commit signing verification.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant={showForm ? "outline" : "default"}
          onClick={() => setShowForm((v) => !v)}
          className="gap-1.5"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          {showForm ? "Cancel" : "Add SSH key"}
        </Button>
      </div>

      <div className="space-y-4 p-5">
        {showForm && (
          <form
            onSubmit={(e) => void handleAdd(e)}
            className="space-y-3 rounded-lg border border-border/70 bg-secondary/20 p-4"
          >
            <Input
              label="Key title"
              placeholder="e.g. MacBook Pro ED25519"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={120}
              required
            />
            <label className="block space-y-1 text-xs font-medium text-foreground">
              <span>Public key</span>
              <textarea
                rows={3}
                placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI... user@laptop"
                value={publicKey}
                onChange={(e) => setPublicKey(e.target.value)}
                required
                className="w-full rounded-lg border border-input bg-background px-3 py-2 font-mono text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setShowForm(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                isLoading={busy}
                disabled={!title.trim() || !publicKey.trim()}
              >
                Save SSH key
              </Button>
            </div>
          </form>
        )}

        {isLoading ? (
          <p className="text-xs text-muted-foreground">Loading SSH keys…</p>
        ) : keys.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border/70 px-4 py-6 text-center text-xs text-muted-foreground">
            No SSH keys added yet. Add your public key or use a Personal Access Token over HTTPS to clone and push.
          </div>
        ) : (
          <ul className="divide-y divide-border/60 rounded-lg border border-border/70">
            {keys.map((key) => (
              <li key={key.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">{key.title}</span>
                    <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                      {key.key_type}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="truncate font-mono text-[11px] text-muted-foreground">
                      {key.fingerprint}
                    </code>
                    <button
                      type="button"
                      onClick={() => void copyFingerprint(key.fingerprint)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-secondary hover:text-foreground"
                      title="Copy SHA-256 fingerprint"
                    >
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      Copy
                    </button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Added {new Date(key.created_at).toLocaleDateString()}
                  </p>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => setDeleteTarget(key)}
                  className="gap-1 text-destructive hover:bg-destructive/10"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Delete
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Delete SSH key"
        description={
          deleteTarget
            ? `Remove SSH key "${deleteTarget.title}" (${deleteTarget.fingerprint})?`
            : undefined
        }
        confirmText="Delete key"
        variant="destructive"
      />
    </section>
  );
}
