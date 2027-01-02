import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, HardDriveDownload, ShieldCheck } from "lucide-react";
import { request } from "../../lib/api/client";
import { Button } from "../ui/Button";
import { useToast } from "../ui/Toast";
import { formatRelativeTime } from "../../lib/utils";

interface BackupRecord {
  id: string;
  item_count: number;
  size_bytes: number;
  sha256: string;
  status: string;
  created_at: string;
}

interface BackupManifest {
  format_version: number;
  workspace_id: string;
  workspace_name: string;
  exported_at: string;
  sha256: string;
  counts: { projects: number; issues: number; sprints: number; docs: number; assets: number };
  data: unknown;
}

export function WorkspaceBackupPanel({
  workspaceId,
  isAdmin,
}: {
  workspaceId: string;
  isAdmin: boolean;
}) {
  const client = useQueryClient();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [verifyResult, setVerifyResult] = useState<{
    valid: boolean;
    computed_sha256: string;
  } | null>(null);

  const history = useQuery({
    queryKey: ["workspace-backups", workspaceId],
    queryFn: () => request<BackupRecord[]>(`/workspaces/${workspaceId}/backups`),
    enabled: Boolean(workspaceId) && isAdmin,
  });

  const exportBackup = useMutation({
    mutationFn: () =>
      request<BackupManifest>(`/workspaces/${workspaceId}/backups/export`, {
        method: "POST",
      }),
    onSuccess: (manifest) => {
      const blob = new Blob([JSON.stringify(manifest, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kanbrix-backup-${manifest.workspace_name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${manifest.exported_at.slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      void client.invalidateQueries({ queryKey: ["workspace-backups", workspaceId] });
      toast(
        `Backup exported (${manifest.counts.projects} projects, ${manifest.counts.issues} issues, ${manifest.counts.docs} docs)`,
        "success",
      );
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  const handleVerifyFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { sha256?: string; data?: unknown };
      if (!parsed.sha256 || !parsed.data) {
        toast("Not a valid Kanbrix backup manifest JSON file", "error");
        return;
      }
      const res = await request<{ valid: boolean; computed_sha256: string }>(
        `/workspaces/${workspaceId}/backups/verify`,
        {
          method: "POST",
          body: JSON.stringify({ sha256: parsed.sha256, data: parsed.data }),
        },
      );
      setVerifyResult(res);
      toast(
        res.valid
          ? "Backup SHA-256 integrity verified!"
          : "Backup integrity check FAILED — checksum mismatch",
        res.valid ? "success" : "error",
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to verify backup file", "error");
    }
  };

  if (!isAdmin) return null;

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <HardDriveDownload className="h-4 w-4 text-primary" aria-hidden="true" />
            Workspace Backup &amp; Integrity Verification
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Export a SHA-256 signed snapshot of all projects, issues, sprints, docs, and CMDB assets, or verify any previously exported backup archive.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            isLoading={exportBackup.isPending}
            onClick={() => exportBackup.mutate()}
          >
            <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Export Snapshot
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => fileRef.current?.click()}
          >
            <ShieldCheck className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Verify Archive
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleVerifyFile(f);
              e.target.value = "";
            }}
          />
        </div>
      </div>

      {verifyResult && (
        <div
          className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
            verifyResult.valid
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-destructive/40 bg-destructive/10 text-destructive"
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {verifyResult.valid ? "Checksum verified" : "Checksum mismatch"} ·{" "}
            <code className="font-mono">{verifyResult.computed_sha256.slice(0, 16)}…</code>
          </span>
        </div>
      )}

      {(history.data ?? []).length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Recent snapshots</p>
          <div className="divide-y divide-border/60 rounded-lg border border-border/70">
            {(history.data ?? []).slice(0, 6).map((b) => (
              <div
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <span className="font-mono text-muted-foreground">
                  sha256:{b.sha256.slice(0, 14)}…
                </span>
                <span className="text-foreground">
                  {b.item_count} items · {(b.size_bytes / 1024).toFixed(1)} KB
                </span>
                <span className="text-muted-foreground">{formatRelativeTime(b.created_at)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
