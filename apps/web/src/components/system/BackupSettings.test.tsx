import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BackupSettings } from "./BackupSettings";
import { api } from "../../lib/api";

vi.mock("../ui/Toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

describe("BackupSettings", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(api.systemBackups, "settings").mockResolvedValue({
      enabled: true,
      interval_hours: 24,
      retention_count: 7,
      next_run_at: "2026-12-03T00:00:00Z",
      updated_at: "2026-12-02T00:00:00Z",
      cloud_provider: "google_drive",
      cloud_folder: "Kanbrix Backups",
      has_cloud_access_token: true,
    });
    vi.spyOn(api.systemBackups, "list").mockResolvedValue([
      {
        id: "b-1",
        created_at: "2026-12-02T00:00:00Z",
        trigger: "manual",
        status: "ready",
        filename: "kanbrix-backup-20261202.tar.gz",
        size_bytes: 2048,
      },
    ]);
  });

  it("saves Google Drive or OneDrive backup settings and triggers cloud upload", async () => {
    const updateSpy = vi.spyOn(api.systemBackups, "updateSettings").mockResolvedValue({
      enabled: true,
      interval_hours: 24,
      retention_count: 7,
      next_run_at: "2026-12-03T00:00:00Z",
      updated_at: "2026-12-02T00:00:00Z",
      cloud_provider: "onedrive",
      cloud_folder: "Team Backups",
      has_cloud_access_token: true,
    });
    const uploadSpy = vi.spyOn(api.systemBackups, "uploadToCloud").mockResolvedValue({
      id: "b-1",
      created_at: "2026-12-02T00:00:00Z",
      trigger: "manual",
      status: "ready",
      filename: "kanbrix-backup-20261202.tar.gz",
      size_bytes: 2048,
      cloud_provider: "onedrive",
      cloud_status: "uploaded",
      cloud_web_url: "https://onedrive.live.com/item",
    });

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <BackupSettings userId="admin-1" />
      </QueryClientProvider>,
    );

    const providerSelect = await screen.findByLabelText("Cloud backup destination");
    expect(providerSelect).toHaveValue("google_drive");

    fireEvent.click(screen.getByRole("button", { name: /Upload to Google Drive/i }));
    await waitFor(() => expect(uploadSpy).toHaveBeenCalledWith("b-1"));

    fireEvent.change(providerSelect, { target: { value: "onedrive" } });
    fireEvent.change(screen.getByLabelText("Cloud backup folder"), { target: { value: "Team Backups" } });
    fireEvent.change(screen.getByLabelText("Cloud access token"), { target: { value: "od-token" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith({
        enabled: true,
        interval_hours: 24,
        retention_count: 7,
        cloud_provider: "onedrive",
        cloud_folder: "Team Backups",
        cloud_access_token: "od-token",
        clear_cloud_token: undefined,
      }),
    );
  });
});
