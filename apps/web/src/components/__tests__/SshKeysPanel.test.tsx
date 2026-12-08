import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SshKeysPanel } from "../SshKeysPanel";
import { ToastProvider } from "../ui/Toast";

vi.mock("../../lib/api/git", () => ({
  sshKeysApi: {
    list: vi.fn().mockResolvedValue([
      {
        id: "key-1",
        title: "Work Laptop",
        key_type: "ssh-ed25519",
        fingerprint: "SHA256:testfingerprint123",
        created_at: "2026-12-08T00:00:00Z",
      },
    ]),
    create: vi.fn(),
    remove: vi.fn(),
  },
}));

describe("SshKeysPanel", () => {
  it("renders registered SSH keys with fingerprint", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <SshKeysPanel userId="user-1" />
        </ToastProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Work Laptop")).toBeInTheDocument();
    });
    expect(screen.getByText("ssh-ed25519")).toBeInTheDocument();
    expect(screen.getByText("SHA256:testfingerprint123")).toBeInTheDocument();
  });
});
