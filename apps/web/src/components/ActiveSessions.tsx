import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import { ConfirmAction } from "./ui/ActionDialogs";
import { Button } from "./ui/Button";
import { useToast } from "./ui/Toast";

function formatWhen(value: string) {
  try {
    return new Date(value).toLocaleString();
  } catch {
    return value;
  }
}

export function ActiveSessions() {
  const { user } = useAuth();
  const client = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [confirmOthers, setConfirmOthers] = useState(false);
  const [revokeId, setRevokeId] = useState<string | null>(null);

  const sessionsQuery = useQuery({
    queryKey: ["auth-sessions", user?.id],
    enabled: !!user,
    queryFn: () => api.auth.listSessions(),
  });

  async function revoke(id: string) {
    setRevokeId(null);
    setBusy(true);
    try {
      await api.auth.revokeSession(id);
      await client.invalidateQueries({ queryKey: ["auth-sessions", user?.id] });
      toast("Session revoked", "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not revoke session", "error");
    } finally {
      setBusy(false);
    }
  }

  async function revokeOthers() {
    setConfirmOthers(false);
    setBusy(true);
    try {
      await api.auth.revokeOtherSessions();
      await client.invalidateQueries({ queryKey: ["auth-sessions", user?.id] });
      toast("Other sessions signed out", "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not sign out other sessions", "error");
    } finally {
      setBusy(false);
    }
  }

  const sessions = sessionsQuery.data ?? [];

  return (
    <section className="rounded-xl border border-border/70 bg-card shadow-[var(--shadow-sm)]">
      {confirmOthers && (
        <ConfirmAction
          title="Sign out other sessions?"
          description="All devices except this one will need to sign in again."
          action="Sign out others"
          onCancel={() => setConfirmOthers(false)}
          onConfirm={revokeOthers}
        />
      )}
      {revokeId && (
        <ConfirmAction
          title="Revoke this session?"
          description="That device will need to sign in again."
          action="Revoke session"
          onCancel={() => setRevokeId(null)}
          onConfirm={() => revoke(revokeId)}
        />
      )}
      <div className="border-b border-border/60 px-4 py-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">Active sessions</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Review where you are signed in and revoke sessions you do not recognize.
          </p>
        </div>
        <Button type="button" size="sm" variant="secondary" disabled={busy || sessions.length < 2} onClick={() => setConfirmOthers(true)}>
          Sign out others
        </Button>
      </div>
      <ul className="divide-y divide-border/60">
        {sessions.length === 0 && (
          <li className="px-4 py-3 text-sm text-muted-foreground">No active sessions.</li>
        )}
        {sessions.map(session => (
          <li key={session.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
            <div className="min-w-0">
              <p className="font-medium text-foreground">
                {session.current ? "This device" : session.user_agent || "Unknown device"}
              </p>
              <p className="text-xs text-muted-foreground">
                Started {formatWhen(session.created_at)}
                {session.ip_address ? ` · ${session.ip_address}` : ""}
              </p>
            </div>
            {!session.current && (
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setRevokeId(session.id)}>
                Revoke
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
