import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { api, notifyUnauthorized } from "../lib/api";
import { AuthProvider, useAuth } from "./AuthContext";

let activeClient = new QueryClient();

function AuthWrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={activeClient}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  );
}

function withClient(client = new QueryClient()) {
  activeClient = client;
  return AuthWrapper;
}

it("keeps a successful sign-in when the initial session check fails later", async () => {
  const user = { id: "u1", name: "Ada", email: "ada@example.test", created_at: "2026-01-01" };
  let rejectSession!: (error: Error) => void;
  const initialSession = new Promise<never>((_, reject) => { rejectSession = reject; });
  const me = vi.spyOn(api.auth, "me").mockReturnValue(initialSession);
  const login = vi.spyOn(api.auth, "login").mockResolvedValue({ user });
  try {
    const { result } = renderHook(useAuth, { wrapper: withClient() });
    expect(result.current.isLoading).toBe(true);

    await act(() => result.current.login(user.email, "test-password"));
    expect(result.current.isLoading).toBe(false);
    await act(async () => {
      rejectSession(new Error("No session before sign-in"));
    });

    expect(result.current.user).toEqual(user);
    expect(result.current.isLoading).toBe(false);
  } finally {
    me.mockRestore();
    login.mockRestore();
  }
});

it("clears cached queries on logout and unauthorized events", async () => {
  const user = { id: "u1", name: "Ada", email: "ada@example.test", created_at: "2026-01-01" };
  const client = new QueryClient();
  client.setQueryData(["secret"], "cached-value");
  const me = vi.spyOn(api.auth, "me").mockResolvedValue(user);
  const logout = vi.spyOn(api.auth, "logout").mockResolvedValue(undefined);
  try {
    const { result } = renderHook(useAuth, { wrapper: withClient(client) });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.user).toEqual(user);

    await act(() => result.current.logout());
    expect(result.current.user).toBeNull();
    expect(client.getQueryData(["secret"])).toBeUndefined();

    client.setQueryData(["secret"], "cached-again");
    act(() => notifyUnauthorized());
    expect(client.getQueryData(["secret"])).toBeUndefined();
  } finally {
    me.mockRestore();
    logout.mockRestore();
  }
});
