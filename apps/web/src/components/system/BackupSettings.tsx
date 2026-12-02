import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CloudUpload, Download, HardDrive, Play } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError, api } from "../../lib/api";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { SelectBox } from "../ui/SelectBox";
import { useToast } from "../ui/Toast";

type CloudProvider = "none" | "google_drive" | "onedrive";

function cloudProviderLabel(provider?: string | null) {
  if (provider === "google_drive") return "Google Drive";
  if (provider === "onedrive") return "OneDrive";
  return "Local only";
}

function formatBytes(size?: number | null) {
  if (size == null) return "—";
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MiB`;
  if (size >= 1024) return `${(size / 1024).toFixed(1)} KiB`;
  return `${size} B`;
}

function formatWhen(value?: string | null) {
  if (!value) return "—";
  return new Date(value).toLocaleString();
}

export function BackupSettings({ userId }: { userId: string }) {
  const client = useQueryClient();
  const { toast } = useToast();
  const settingsQuery = useQuery({
    queryKey: ["system-backup-settings", userId],
    queryFn: () => api.systemBackups.settings(),
    retry: (count, error) => !(error instanceof ApiError && error.status === 403) && count < 3,
  });
  const backupsQuery = useQuery({
    queryKey: ["system-backups", userId],
    queryFn: () => api.systemBackups.list(),
    enabled: settingsQuery.isSuccess,
    refetchInterval: query =>
      query.state.data?.some(item => item.status === "running") ? 3000 : false,
  });

  const [enabled, setEnabled] = useState(false);
  const [intervalHours, setIntervalHours] = useState(24);
  const [retentionCount, setRetentionCount] = useState(7);
  const [cloudProvider, setCloudProvider] = useState<CloudProvider>("none");
  const [cloudFolder, setCloudFolder] = useState("Kanbrix Backups");
  const [cloudToken, setCloudToken] = useState("");
  const [clearCloudToken, setClearCloudToken] = useState(false);
  const [uploadingId, setUploadingId] = useState<string | null>(null);

  useEffect(() => {
    if (!settingsQuery.data) return;
    setEnabled(settingsQuery.data.enabled);
    setIntervalHours(settingsQuery.data.interval_hours);
    setRetentionCount(settingsQuery.data.retention_count);
    setCloudProvider(settingsQuery.data.cloud_provider ?? "none");
    setCloudFolder(settingsQuery.data.cloud_folder || "Kanbrix Backups");
    setCloudToken("");
    setClearCloudToken(false);
  }, [settingsQuery.data]);

  const saveSettings = useMutation({
    mutationFn: () =>
      api.systemBackups.updateSettings({
        enabled,
        interval_hours: intervalHours,
        retention_count: retentionCount,
        cloud_provider: cloudProvider,
        cloud_folder: cloudFolder.trim() || "Kanbrix Backups",
        cloud_access_token: cloudToken.trim() || undefined,
        clear_cloud_token: clearCloudToken || undefined,
      }),
    onSuccess: data => {
      client.setQueryData(["system-backup-settings", userId], data);
      setCloudToken("");
      setClearCloudToken(false);
      toast("Backup settings saved", "success");
    },
    onError: (error: Error) => toast(error.message || "Could not save backup settings", "error"),
  });

  const runNow = useMutation({
    mutationFn: () => api.systemBackups.run(),
    onSuccess: async () => {
      toast("Backup started", "success");
      await backupsQuery.refetch();
    },
    onError: (error: Error) => toast(error.message || "Could not start backup", "error"),
  });

  async function downloadBackup(id: string, filename?: string | null) {
    try {
      const response = await fetch(api.systemBackups.downloadUrl(id), {
        credentials: "include",
      });
      if (!response.ok) {
        throw new Error("Download failed");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename || `kanbrix-backup-${id}.tar.gz`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Download failed", "error");
    }
  }

  async function uploadBackupToCloud(id: string) {
    if (uploadingId) return;
    setUploadingId(id);
    try {
      await api.systemBackups.uploadToCloud(id);
      toast(`Uploaded to ${cloudProviderLabel(cloudProvider)}`, "success");
      await backupsQuery.refetch();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Cloud upload failed", "error");
      await backupsQuery.refetch();
    } finally {
      setUploadingId(null);
    }
  }

  if (settingsQuery.isError) {
    return (
      <p className="text-sm text-muted-foreground">
        {settingsQuery.error instanceof ApiError && settingsQuery.error.status === 403
          ? "Backup controls are available to the instance backup administrator."
          : "Could not load backup settings."}
      </p>
    );
  }

  if (!settingsQuery.data) {
    return <p className="text-sm text-muted-foreground">Loading backup settings…</p>;
  }

  const dirty =
    enabled !== settingsQuery.data.enabled
    || intervalHours !== settingsQuery.data.interval_hours
    || retentionCount !== settingsQuery.data.retention_count
    || cloudProvider !== (settingsQuery.data.cloud_provider ?? "none")
    || (cloudFolder.trim() || "Kanbrix Backups") !== (settingsQuery.data.cloud_folder || "Kanbrix Backups")
    || cloudToken.trim().length > 0
    || clearCloudToken;
  const cloudConfigured =
    settingsQuery.data.cloud_provider !== "none" && settingsQuery.data.has_cloud_access_token;

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 grid h-8 w-8 place-items-center rounded-md bg-secondary text-foreground">
          <HardDrive className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Instance backups</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Downloadable archives of PostgreSQL and uploads. Restore remains a manual ops step.
          </p>
        </div>
      </div>

      <form
        className="space-y-3 rounded-lg border border-border/60 bg-secondary/20 p-3"
        onSubmit={event => {
          event.preventDefault();
          saveSettings.mutate();
        }}
      >
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={enabled}
            onChange={event => setEnabled(event.target.checked)}
          />
          Enable automatic backups
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1.5 text-sm">
            <span>Schedule</span>
            <SelectBox
              fullWidth
              aria-label="Backup schedule"
              value={String(intervalHours)}
              onChange={event => setIntervalHours(Number(event.target.value))}
            >
              <option value="6">Every 6 hours</option>
              <option value="12">Every 12 hours</option>
              <option value="24">Every day</option>
              <option value="168">Every week</option>
            </SelectBox>
          </label>
          <label className="block space-y-1.5 text-sm">
            <span>Keep last</span>
            <SelectBox
              fullWidth
              aria-label="Backup retention"
              value={String(retentionCount)}
              onChange={event => setRetentionCount(Number(event.target.value))}
            >
              {[3, 5, 7, 14, 30].map(count => (
                <option key={count} value={count}>
                  {count} backups
                </option>
              ))}
            </SelectBox>
          </label>
        </div>

        <p className="text-xs text-muted-foreground">
          Next scheduled run: {formatWhen(settingsQuery.data.next_run_at)}
        </p>

        <div className="space-y-3 border-t border-border/60 pt-3">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1.5 text-sm">
              <span>Cloud backup destination</span>
              <SelectBox
                fullWidth
                aria-label="Cloud backup destination"
                value={cloudProvider}
                onChange={event => setCloudProvider(event.target.value as CloudProvider)}
              >
                <option value="none">Local only</option>
                <option value="google_drive">Google Drive</option>
                <option value="onedrive">Microsoft OneDrive</option>
              </SelectBox>
            </label>
            {cloudProvider !== "none" && (
              <Input
                label="Destination folder"
                aria-label="Cloud backup folder"
                value={cloudFolder}
                maxLength={120}
                onChange={event => setCloudFolder(event.target.value)}
                placeholder="Kanbrix Backups"
              />
            )}
          </div>

          {cloudProvider !== "none" && (
            <div className="space-y-2">
              <Input
                label={
                  cloudProvider === "google_drive"
                    ? "Google Drive OAuth access token"
                    : "OneDrive OAuth access token"
                }
                type="password"
                aria-label="Cloud access token"
                value={cloudToken}
                onChange={event => {
                  setCloudToken(event.target.value);
                  if (event.target.value) setClearCloudToken(false);
                }}
                placeholder={
                  settingsQuery.data.has_cloud_access_token && !clearCloudToken
                    ? "Token saved (enter new token to replace)"
                    : "Paste Bearer OAuth token"
                }
              />
              {settingsQuery.data.has_cloud_access_token && (
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={clearCloudToken}
                    onChange={event => setClearCloudToken(event.target.checked)}
                  />
                  Remove saved access token
                </label>
              )}
              <p className="text-xs text-muted-foreground">
                {cloudProvider === "google_drive"
                  ? "Requires a Google Drive API OAuth token with drive.file scope."
                  : "Requires a Microsoft Graph OAuth token with Files.ReadWrite scope."}
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" isLoading={saveSettings.isPending} disabled={!dirty}>
            Save settings
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="gap-1.5"
            isLoading={runNow.isPending}
            onClick={() => runNow.mutate()}
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Run backup now
          </Button>
        </div>
      </form>

      <div className="space-y-2">
        <h4 className="text-sm font-semibold">Recent backups</h4>
        {backupsQuery.isError && (
          <p className="text-sm text-destructive">Could not load backups.</p>
        )}
        {backupsQuery.data && backupsQuery.data.length === 0 && (
          <p className="text-sm text-muted-foreground">No backups yet.</p>
        )}
        {backupsQuery.data && backupsQuery.data.length > 0 && (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border/70">
            {backupsQuery.data.map(backup => (
              <li key={backup.id} className="flex flex-wrap items-center gap-3 bg-card px-3 py-3 text-sm">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="truncate font-medium">
                    {backup.filename || backup.id}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatWhen(backup.created_at)} · {backup.trigger} · {backup.status}
                    {backup.size_bytes != null ? ` · ${formatBytes(backup.size_bytes)}` : ""}
                    {backup.cloud_status === "uploaded" && backup.cloud_provider
                      ? ` · Synced to ${cloudProviderLabel(backup.cloud_provider)}`
                      : ""}
                  </p>
                  {backup.error && (
                    <p className="text-xs text-destructive">{backup.error}</p>
                  )}
                  {backup.cloud_error && (
                    <p className="text-xs text-destructive">{backup.cloud_error}</p>
                  )}
                </div>
                {backup.status === "ready" && (
                  <div className="flex flex-wrap items-center gap-2">
                    {backup.cloud_web_url && (
                      <a
                        href={backup.cloud_web_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-medium text-primary underline"
                      >
                        View in {cloudProviderLabel(backup.cloud_provider)}
                      </a>
                    )}
                    {cloudConfigured && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="gap-1.5"
                        isLoading={uploadingId === backup.id}
                        disabled={Boolean(uploadingId)}
                        onClick={() => void uploadBackupToCloud(backup.id)}
                      >
                        <CloudUpload className="h-3.5 w-3.5" aria-hidden="true" />
                        {backup.cloud_status === "uploaded"
                          ? "Re-upload"
                          : `Upload to ${cloudProviderLabel(settingsQuery.data.cloud_provider)}`}
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="gap-1.5"
                      onClick={() => void downloadBackup(backup.id, backup.filename)}
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Download
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
