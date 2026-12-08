import type React from "react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Input } from "../components/ui/Input";
import { Button } from "../components/ui/Button";
import { useToast } from "../components/ui/Toast";
import { useDocumentMeta } from "../lib/useDocumentMeta";
import { api } from "../lib/api";

export function ForgotPasswordPage() {
  useDocumentMeta({
    title: "Reset password | Kanbrix",
    description: "Request a Kanbrix password reset link.",
  });
  const [email, setEmail] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const { toast } = useToast();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;
    try {
      setIsLoading(true);
      await api.auth.requestPasswordReset(email);
      setSent(true);
      toast("If that email exists, a reset link was sent.", "success");
    } catch (err: any) {
      toast(err.message || "Could not start password reset", "error");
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
          <h1 className="page-heading">Reset your password</h1>
          <p className="text-xs text-muted-foreground">
            Enter your account email. We will send a reset link when email delivery is configured.
          </p>
        </div>
        <div className="border-t border-border pt-6 space-y-4 md:border-t-0 md:border-l md:pl-10 md:pt-0">
          {sent ? (
            <p className="text-sm text-muted-foreground">
              Check your inbox for a reset link. It expires in one hour.
            </p>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <Input
                type="email"
                label="Email"
                placeholder="alex@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <Button type="submit" className="w-full" isLoading={isLoading}>
                Send reset link
              </Button>
            </form>
          )}
          <div className="pt-2 text-center text-xs text-muted-foreground">
            <Link to="/login" className="font-semibold text-primary hover:underline">
              Back to sign in
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
