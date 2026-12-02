import { request } from "./client";

export interface BackupSettingsResponse {
  enabled: boolean;
  interval_hours: number;
  retention_count: number;
  next_run_at?: string | null;
  updated_at: string;
  cloud_provider: "none" | "google_drive" | "onedrive";
  cloud_folder: string;
  has_cloud_access_token: boolean;
}

export interface BackupRecord {
  id: string;
  created_at: string;
  finished_at?: string | null;
  created_by?: string | null;
  trigger: string;
  status: string;
  filename?: string | null;
  size_bytes?: number | null;
  error?: string | null;
  cloud_provider?: string | null;
  cloud_status?: string | null;
  cloud_remote_id?: string | null;
  cloud_web_url?: string | null;
  cloud_error?: string | null;
}

export const systemBackupsApi = {
  settings: () => request<BackupSettingsResponse>("/system/backups/settings"),
  updateSettings: (body: {
    enabled: boolean;
    interval_hours: number;
    retention_count: number;
    cloud_provider?: "none" | "google_drive" | "onedrive";
    cloud_folder?: string;
    cloud_access_token?: string;
    clear_cloud_token?: boolean;
  }) =>
    request<BackupSettingsResponse>("/system/backups/settings", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  list: () => request<BackupRecord[]>("/system/backups"),
  run: () => request<BackupRecord>("/system/backups", { method: "POST" }),
  uploadToCloud: (id: string) =>
    request<BackupRecord>(`/system/backups/${id}/upload-cloud`, { method: "POST" }),
  downloadUrl: (id: string) => `/api/v1/system/backups/${id}/download`,
};
