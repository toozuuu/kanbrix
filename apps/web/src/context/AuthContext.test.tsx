import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { api } from "../lib/api";
import { AuthProvider, useAuth } from "./AuthContext";

it("keeps a successful sign-in when the initial session check fails later", async () => {
  const user = { id: "u1", name: "Ada", email: "ada@example.test", created_at: "2026-01-01" };
  let rejectSession!: (error: Error) => void;
  const initialSession = new Promise<never>((_, reject) => { rejectSession = reject; });
  const me = vi.spyOn(api.auth, "me").mockReturnValue(initialSession);
  const login = vi.spyOn(api.auth, "login").mockResolvedValue({ user });
  try {
    const { result } = renderHook(useAuth, { wrapper: AuthProvider });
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
