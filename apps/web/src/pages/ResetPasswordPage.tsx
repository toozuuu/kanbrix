import type React from "react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Input } from "../components/ui/Input";
import { Button } from "../components/ui/Button";
import { useToast } from "../components/ui/Toast";
import { useDocumentMeta } from "../lib/useDocumentMeta";
import { api } from "../lib/api";

export function ResetPasswordPage() {
  useDocumentMeta({
    title: "Choose a new password | Kanbrix",
    description: "Set a new Kanbrix account password.",
  });
  const [params] = useSearchParams();
  const token = useMemo(() => params.get("token")?.trim() ?? "", [params]);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const navigate = useNavigate();
  const { toast } = useToast();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) {
      toast("Reset link is missing or invalid", "error");
      return;
    }
    if (password.length < 8) {
      toast("Password must be at least 8 characters", "error");
      return;
    }
    if (password !== confirm) {
      toast("Passwords do not match", "error");
      return;
    }
    try {
      setIsLoading(true);
      await api.auth.confirmPasswordReset({ token, password });
      toast("Password updated. Sign in with your new password.", "success");
      navigate("/login", { replace: true });
    } catch (err: any) {
      toast(err.message || "Could not reset password", "error");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-dvh bg-gradient-to-b from-primary/[0.05] via-background to-background flex flex-col items-center justify-center p-4">
      <div className="auth-layout rounded-2xl border border-border/75 bg-card p-6 sm:p-8 shadow-[var(--shadow-lg)]">
        <div className="space-y-3">
          <Link to="/" className="inline-flex items-center gap-2 font-bold tracking-tight text-foreground">
            <img src="/kanbrix.svg" alt="" width="32" height="32" />
            <span className="text-lg">Kanbrix</span>
          </Link>
          <h1 className="page-heading">Choose a new password</h1>
          <p className="text-xs text-muted-foreground">
            This also signs out other sessions and revokes personal access tokens.
          </p>
        </div>
        <div className="border-t border-border pt-6 space-y-4 md:border-t-0 md:border-l md:pl-10 md:pt-0">
          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              type="password"
              autoComplete="new-password"
              label="New password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
            />
            <Input
              type="password"
              autoComplete="new-password"
              label="Confirm password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
              minLength={8}
            />
            <Button type="submit" className="w-full" isLoading={isLoading} disabled={!token}>
              Update password
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
