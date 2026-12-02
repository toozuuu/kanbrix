import { useEffect, useState } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { Check, ShieldAlert, ShieldCheck, Plug } from "lucide-react";
import { Button } from "../components/ui/Button";
import { ProjectSpinner } from "../components/ui/ProjectSpinner";
import { useAuth } from "../context/AuthContext";
import { useDocumentMeta } from "../lib/useDocumentMeta";
import { api } from "../lib/api";

type AuthorizeInfo = {
  client_id: string;
  client_name: string;
  client_uri: string | null;
  redirect_uri: string;
  scopes: string[];
  resource: string | null;
  state: string | null;
};

const SCOPE_LABELS: Record<string, { title: string; description: string }> = {
  "kanbrix.read": {
    title: "Read workspaces, projects, and tickets",
    description: "List workspaces, search and read issues, comments, sprints, docs, and reports.",
  },
  "kanbrix.write": {
    title: "Create and update tickets and comments",
    description: "Create issues, update fields or workflow status, add comments, link issues, and edit docs.",
  },
};

function formatRedirectHost(uri: string) {
  try {
    const parsed = new URL(uri);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.origin
      : `${parsed.protocol}//${parsed.host}`;
  } catch {
    return uri;
  }
}

export function OAuthAuthorizePage() {
  useDocumentMeta({
    title: "Authorize Application | Kanbrix",
    description: "Review and approve access for an external AI assistant or MCP application.",
  });

  const { user, isLoading: authLoading } = useAuth();
  const location = useLocation();
  const [info, setInfo] = useState<AuthorizeInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState<"approve" | "deny" | null>(null);
  const [allowWrite, setAllowWrite] = useState(true);

  useEffect(() => {
    if (authLoading || !user) return;
    let active = true;
    setLoading(true);
    setError(null);

    api.oauth
      .authorizeInfo(location.search)
      .then((data) => {
        if (!active) return;
        setInfo(data);
        setAllowWrite(data.scopes.includes("kanbrix.write"));
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Invalid authorization request.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [authLoading, user, location.search]);

  if (authLoading) {
    return <ProjectSpinner fullScreen message="Checking your session…" />;
  }

  if (!user) {
    const returnTo = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?return_to=${encodeURIComponent(returnTo)}`} replace />;
  }

  async function decide(approved: boolean) {
    if (!info) return;
    const params = new URLSearchParams(location.search);
    const grantedScopes = info.scopes.filter((s) => s !== "kanbrix.write" || allowWrite);
    setSubmitting(approved ? "approve" : "deny");
    setError(null);
    try {
      const result = await api.oauth.authorizeApprove({
        client_id: info.client_id,
        redirect_uri: info.redirect_uri,
        response_type: params.get("response_type") ?? "code",
        scope: grantedScopes.join(" "),
        state: params.get("state") ?? undefined,
        code_challenge: params.get("code_challenge") ?? "",
        code_challenge_method: params.get("code_challenge_method") ?? "S256",
        resource: params.get("resource") ?? undefined,
        approved,
      });
      window.location.assign(result.redirect_to);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not complete authorization.");
      setSubmitting(null);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-primary/[0.05] via-background to-background flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-border/75 bg-card p-6 sm:p-7 shadow-[var(--shadow-lg)] space-y-5">
        <div className="flex items-center justify-between">
          <Link to="/" className="inline-flex items-center gap-2 font-bold tracking-tight text-foreground">
            <img src="/kanbrix.svg" alt="" width="28" height="28" />
            <span className="text-base">Kanbrix</span>
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
            <Plug className="h-3 w-3" />
            MCP OAuth
          </span>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-muted-foreground">
            Validating authorization request…
          </div>
        ) : error && !info ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-3.5 text-sm text-destructive">
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium">Authorization request invalid</p>
                <p className="mt-1 text-xs opacity-90">{error}</p>
              </div>
            </div>
            <Link to="/dashboard">
              <Button variant="outline" className="w-full">
                Return to Kanbrix
              </Button>
            </Link>
          </div>
        ) : info ? (
          <>
            <div className="space-y-1.5">
              <h1 className="text-lg font-semibold tracking-tight text-foreground">
                Authorize <span className="text-primary">{info.client_name}</span>
              </h1>
              <p className="text-xs text-muted-foreground">
                Signed in as <strong className="text-foreground">{user.name}</strong> ({user.email}).
                Approving grants this application access to your Kanbrix workspaces according to your workspace roles.
              </p>
            </div>

            <div className="rounded-xl border border-border bg-muted/30 p-3.5 space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Requested permissions
              </p>
              <ul className="space-y-2.5">
                {info.scopes.map((scope) => {
                  const meta = SCOPE_LABELS[scope] ?? {
                    title: scope,
                    description: "Access granted to this OAuth scope.",
                  };
                  const isWrite = scope === "kanbrix.write";
                  return (
                    <li key={scope} className="flex items-start gap-2.5 text-xs">
                      {isWrite ? (
                        <input
                          type="checkbox"
                          checked={allowWrite}
                          onChange={(e) => setAllowWrite(e.target.checked)}
                          className="mt-0.5 h-4 w-4 rounded border-border accent-primary"
                          aria-label={meta.title}
                        />
                      ) : (
                        <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-primary/15 text-primary">
                          <Check className="h-3 w-3" />
                        </span>
                      )}
                      <div>
                        <p className="font-medium text-foreground">{meta.title}</p>
                        <p className="text-muted-foreground">{meta.description}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="rounded-lg border border-border/70 px-3 py-2 text-[11px] text-muted-foreground space-y-1">
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                <span>
                  Redirects to <strong className="text-foreground">{formatRedirectHost(info.redirect_uri)}</strong>
                </span>
              </div>
              <p>You can revoke access at any time under Settings → Personal → Connected AI apps.</p>
            </div>

            {error && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                disabled={submitting !== null}
                isLoading={submitting === "deny"}
                onClick={() => void decide(false)}
              >
                Deny
              </Button>
              <Button
                type="button"
                disabled={submitting !== null}
                isLoading={submitting === "approve"}
                onClick={() => void decide(true)}
              >
                Allow access
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
