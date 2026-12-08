import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, Package, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { releaseAssetsApi } from "../lib/api/forgeDevHub";
import { copyTextToClipboard } from "../lib/utils";
import { Button } from "./ui/Button";
import { useToast } from "./ui/Toast";

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

export function ReleaseAssetsSection({
  projectId,
  releaseId,
}: {
  projectId: string;
  releaseId: string;
}) {
  const client = useQueryClient();
  const { toast } = useToast();
  const [expanded, setExpanded] = useState(false);
  const [uploading, setUploading] = useState(false);

  const assetsQuery = useQuery({
    queryKey: ["release-assets", projectId, releaseId],
    queryFn: () => releaseAssetsApi.list(projectId, releaseId),
    enabled: expanded,
  });

  const assets = assetsQuery.data ?? [];

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    try {
      await releaseAssetsApi.upload(projectId, releaseId, file);
      await client.invalidateQueries({ queryKey: ["release-assets", projectId, releaseId] });
      toast(`Uploaded ${file.name}`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not upload asset", "error");
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(assetId: string, filename: string) {
    try {
      await releaseAssetsApi.delete(projectId, releaseId, assetId);
      await client.invalidateQueries({ queryKey: ["release-assets", projectId, releaseId] });
      toast(`Deleted ${filename}`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not delete asset", "error");
    }
  }

  return (
    <div className="border-t border-border/50 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((open) => !open)}
          aria-expanded={expanded}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <Package className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{expanded ? "Hide binary assets" : "Binary assets & checksums"}</span>
        </button>

        {expanded && (
          <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs font-medium text-foreground hover:bg-accent">
            <Upload className="h-3 w-3" aria-hidden="true" />
            <span>{uploading ? "Uploading…" : "Upload asset"}</span>
            <input
              type="file"
              className="sr-only"
              disabled={uploading}
              onChange={(e) => void handleFileChange(e)}
            />
          </label>
        )}
      </div>

      {expanded && (
        <div className="mt-2 space-y-1.5">
          {assetsQuery.isPending ? (
            <p className="text-xs text-muted-foreground">Loading assets…</p>
          ) : assets.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No binary assets attached yet. Upload release tarballs, installers, or archives (up to 100 MiB).
            </p>
          ) : (
            <ul className="divide-y divide-border/50 rounded-lg border border-border/60 bg-background/60">
              {assets.map((asset) => (
                <li
                  key={asset.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <a
                      href={releaseAssetsApi.downloadUrl(projectId, releaseId, asset.id)}
                      className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
                    >
                      <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{asset.filename}</span>
                    </a>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
                      <span>{formatBytes(asset.size_bytes)}</span>
                      <span>· {asset.download_count} downloads</span>
                      <span title={asset.sha256}>· sha256:{asset.sha256.slice(0, 12)}…</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      aria-label={`Copy SHA-256 for ${asset.filename}`}
                      onClick={() => {
                        void copyTextToClipboard(asset.sha256).then((ok) => {
                          if (ok) toast("SHA-256 copied", "success");
                        });
                      }}
                    >
                      <Copy className="h-3 w-3" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      aria-label={`Delete asset ${asset.filename}`}
                      onClick={() => void handleDelete(asset.id, asset.filename)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
