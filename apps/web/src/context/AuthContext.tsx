import type React from "react";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { User } from "../types";
import { api, onUnauthorized } from "../lib/api";
import { workspaceSelectionKey } from "../lib/workspaceSelection";

type AuthContextType = {
  user: User | null;
  isLoading: boolean;
  login: (email: string, password: string, invitationToken?: string, totpCode?: string) => Promise<void>;
  register: (name: string, email: string, password: string, invitationToken?: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const sessionVersion = useRef(0);

  const updateSession = useCallback((nextUser: User | null) => {
    sessionVersion.current++;
    setUser(nextUser);
    setIsLoading(false);
  }, []);

  const refreshUser = useCallback(async () => {
    const version = ++sessionVersion.current;
    const me = await api.auth.me().catch(() => null);
    if (version === sessionVersion.current) updateSession(me);
  }, [updateSession]);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  useEffect(() => {
    return onUnauthorized(() => {
      queryClient.clear();
      updateSession(null);
    });
  }, [queryClient, updateSession]);

  const login = async (email: string, password: string, invitationToken?: string, totpCode?: string) => {
    const res = await api.auth.login({
      email,
      password,
      invitation_token: invitationToken,
      ...(totpCode ? { totp_code: totpCode } : {}),
    });
    if (res.joined_workspace_id) localStorage.setItem(workspaceSelectionKey(res.user.id), res.joined_workspace_id);
    queryClient.clear();
    updateSession(res.user);
  };

  const register = async (name: string, email: string, password: string, invitationToken?: string) => {
    const res = await api.auth.register({ name, email, password, invitation_token: invitationToken });
    if (res.joined_workspace_id) localStorage.setItem(workspaceSelectionKey(res.user.id), res.joined_workspace_id);
    queryClient.clear();
    updateSession(res.user);
  };

  const logout = async () => {
    let redirectUrl: string | undefined;
    try {
      const res = await api.auth.logout();
      if (res && typeof res === "object" && "redirect_url" in res && typeof res.redirect_url === "string") {
        redirectUrl = res.redirect_url;
      }
    } finally {
      try {
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith(`kanbrix:pending-board:${user?.id}:`)) localStorage.removeItem(key);
          if (key.startsWith(`kanbrix:offline:${user?.id}:`)) localStorage.removeItem(key);
        }
      } catch {
        // Storage can be disabled by the browser. Always clear the live session.
      }
      queryClient.clear();
      updateSession(null);
    }
    if (redirectUrl) {
      window.location.assign(redirectUrl);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        login,
        register,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
