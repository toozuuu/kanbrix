import { useTheme, type FontScale } from "../context/ThemeContext";
import { SelectBox } from "../components/ui/SelectBox";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../context/AuthContext";
import { useConfiguration } from "../context/useConfiguration";
import { api, request } from "../lib/api";
import { copyTextToClipboard } from "../lib/utils";
import { useMemo, useState } from "react";
import { Copy, ShieldCheck } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { SshKeysPanel } from "../components/SshKeysPanel";
import { PushAndLanguagePanel } from "../components/settings/PushAndLanguagePanel";
import { useToast } from "../components/ui/Toast";
import type { MfaSetup } from "../types";

interface Preferences {
  timezone: string;
  language: string;
  notify: boolean;
}

const ENGLISH_LOCALE = "en-US";

function listTimeZones() {
  const intlWithZones = Intl as typeof Intl & {
    supportedValuesOf?: (key: "timeZone") => string[];
  };
  const supported = intlWithZones.supportedValuesOf?.("timeZone") ?? [];
  const fallback = [
    "UTC",
    "America/New_York",
    "America/Chicago",
    "America/Denver",
    "America/Los_Angeles",
    "America/Toronto",
    "America/Sao_Paulo",
    "Europe/London",
    "Europe/Paris",
    "Europe/Berlin",
    "Europe/Moscow",
    "Africa/Cairo",
    "Asia/Dubai",
    "Asia/Kolkata",
    "Asia/Singapore",
    "Asia/Shanghai",
    "Asia/Tokyo",
    "Australia/Sydney",
    "Pacific/Auckland",
  ];
  return Array.from(new Set([...(supported.length ? supported : fallback)])).sort((a, b) =>
    a.localeCompare(b),
  );
}

function prettyZone(zone: string) {
  return zone.replace(/_/g, " ");
}

function zoneLabel(zone: string, now = new Date()) {
  try {
    const offset = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      timeZoneName: "shortOffset",
    } as Intl.DateTimeFormatOptions)
      .formatToParts(now)
      .find(part => part.type === "timeZoneName")?.value;
    return offset ? `${prettyZone(zone)} (${offset})` : prettyZone(zone);
  } catch {
    return prettyZone(zone);
  }
}

export function usePreferences() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["personal-preferences", user?.id],
    enabled: !!user,
    queryFn: () => request<Preferences>("/auth/preferences"),
  });
}

export function useCalendar() {
  const prefs = usePreferences().data;
  const org = useConfiguration().data?.configuration;
  const zone =
    prefs?.timezone ||
    org?.timezone ||
    Intl.DateTimeFormat().resolvedOptions().timeZone;
  return {
    timeZone: zone,
    day: (date = new Date()) =>
      new Intl.DateTimeFormat("en-CA", {
        timeZone: zone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(date),
    display: (value: string) =>
      new Date(value).toLocaleDateString(ENGLISH_LOCALE, {
        timeZone: zone,
        year: "numeric",
        month: "short",
        day: "numeric",
      }),
  };
}

export function PersonalSettings() {
  const q = usePreferences();
  const { user } = useAuth();
  return q.data && user ? (
    <div className="space-y-4">
      <Editor key={user.id} userId={user.id} initial={q.data} />
      <PushAndLanguagePanel />
      <TwoFactorCard userId={user.id} />
      <SshKeysPanel userId={user.id} />
    </div>
  ) : null;
}

function Editor({ userId, initial }: { userId: string; initial: Preferences }) {
  const { fontScale, setFontScale } = useTheme();
  const orgZone = useConfiguration().data?.configuration.timezone;
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [draft, set] = useState({ ...initial, language: ENGLISH_LOCALE });
  const [busy, pending] = useState(false);
  const client = useQueryClient();
  const { toast } = useToast();
  const timeZones = useMemo(() => {
    const zones = listTimeZones();
    if (draft.timezone && !zones.includes(draft.timezone)) zones.unshift(draft.timezone);
    if (browserZone && !zones.includes(browserZone)) zones.unshift(browserZone);
    return zones;
  }, [browserZone, draft.timezone]);
  const effectiveZone = draft.timezone || orgZone || browserZone;

  return (
    <form
      className="rounded-xl border border-border/70 bg-card shadow-[var(--shadow-sm)]"
      onSubmit={async (e) => {
        e.preventDefault();
        pending(true);
        try {
          const payload = { ...draft, language: ENGLISH_LOCALE };
          const p = await request<Preferences>("/auth/preferences", {
            method: "PUT",
            body: JSON.stringify(payload),
          });
          client.setQueryData(["personal-preferences", userId], p);
          toast("Preferences saved", "success");
        } catch (e) {
          toast(e instanceof Error ? e.message : "Save failed", "error");
        } finally {
          pending(false);
        }
      }}
    >
      <div className="border-b border-border/60 px-4 py-3">
        <h2 className="text-sm font-semibold">Personal preferences</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Calendar, display size, and notification defaults for your account.
        </p>
      </div>
      <div className="space-y-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1 text-sm">
            <span>Time zone</span>
            <SelectBox
              fullWidth
              aria-label="Time zone"
              value={draft.timezone}
              onChange={e => set({ ...draft, timezone: e.target.value })}
            >
              <option value="">
                Use organization time zone{orgZone ? ` (${prettyZone(orgZone)})` : ""}
              </option>
              {timeZones.map(zone => (
                <option key={zone} value={zone}>
                  {zone === browserZone ? `Detected · ${zoneLabel(zone)}` : zoneLabel(zone)}
                </option>
              ))}
            </SelectBox>
            <span className="block text-xs text-muted-foreground">
              Dates and “today” filters use {prettyZone(effectiveZone)}.
            </span>
          </label>
          <label className="block space-y-1 text-sm">
            <span>Font size</span>
            <SelectBox
              fullWidth
              aria-label="Font size"
              value={fontScale}
              onChange={e => setFontScale(e.target.value as FontScale)}
            >
              <option value="compact">Compact (14px)</option>
              <option value="default">Default (16px)</option>
              <option value="comfortable">Comfortable (17px)</option>
              <option value="large">Large (18px)</option>
            </SelectBox>
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={draft.notify}
            onChange={e => set({ ...draft, notify: e.target.checked })}
          />
          Receive organization automation notifications
        </label>
        <div className="flex justify-end border-t border-border/60 pt-3">
          <Button size="sm" isLoading={busy}>
            Save preferences
          </Button>
        </div>
      </div>
    </form>
  );
}

function TwoFactorCard({ userId }: { userId: string }) {
  const client = useQueryClient();
  const { toast } = useToast();
  const mfaKey = ["auth-mfa-status", userId];
  const statusQuery = useQuery({
    queryKey: mfaKey,
    queryFn: () => api.auth.mfa.status(),
    enabled: Boolean(api.auth?.mfa?.status),
  });

  const [setupData, setSetupData] = useState<MfaSetup | null>(null);
  const [confirmCode, setConfirmCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [showDisable, setShowDisable] = useState(false);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [busy, setBusy] = useState(false);

  if (!api.auth?.mfa?.status) return null;

  const enabled = statusQuery.data?.enabled ?? false;
  const remaining = statusQuery.data?.recovery_codes_remaining ?? 0;

  async function copyText(value: string, label: string) {
    if (await copyTextToClipboard(value)) {
      toast(`${label} copied`, "success");
    } else {
      toast("Could not copy to clipboard", "error");
    }
  }

  async function startSetup() {
    setBusy(true);
    try {
      const data = await api.auth.mfa.setup();
      setSetupData(data);
      setRecoveryCodes(null);
      setConfirmCode("");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not start 2FA setup", "error");
    } finally {
      setBusy(false);
    }
  }

  async function confirmSetup(e: React.FormEvent) {
    e.preventDefault();
    if (!confirmCode.trim() || busy) return;
    setBusy(true);
    try {
      const res = await api.auth.mfa.confirm(confirmCode.trim());
      setRecoveryCodes(res.recovery_codes);
      setSetupData(null);
      setConfirmCode("");
      await client.invalidateQueries({ queryKey: mfaKey });
      toast("Two-factor authentication enabled", "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Invalid verification code", "error");
    } finally {
      setBusy(false);
    }
  }

  async function disableMfa(e: React.FormEvent) {
    e.preventDefault();
    if (!disablePassword || !disableCode.trim() || busy) return;
    setBusy(true);
    try {
      await api.auth.mfa.disable({ password: disablePassword, code: disableCode.trim() });
      setShowDisable(false);
      setDisablePassword("");
      setDisableCode("");
      setRecoveryCodes(null);
      await client.invalidateQueries({ queryKey: mfaKey });
      toast("Two-factor authentication disabled", "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not disable 2FA", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-border/70 bg-card shadow-[var(--shadow-sm)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            Two-Factor Authentication (TOTP)
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Protect your account with an authenticator app and one-time recovery codes.
          </p>
        </div>
        {statusQuery.data && (
          <span
            className={
              enabled
                ? "rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400"
                : "rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-muted-foreground"
            }
          >
            {enabled ? "Enabled" : "Disabled"}
          </span>
        )}
      </div>

      <div className="space-y-4 p-4 text-sm">
        {statusQuery.isPending && <p className="text-xs text-muted-foreground">Checking 2FA status…</p>}
        {statusQuery.isError && (
          <p className="text-xs text-destructive">
            Could not load 2FA status.{" "}
            <button type="button" className="underline" onClick={() => void statusQuery.refetch()}>
              Retry
            </button>
          </p>
        )}

        {recoveryCodes && recoveryCodes.length > 0 && (
          <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-foreground">
                Save these one-time recovery codes now — they won’t be shown again.
              </p>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => void copyText(recoveryCodes.join("\n"), "Recovery codes")}
                className="gap-1"
              >
                <Copy className="h-3 w-3" aria-hidden="true" />
                Copy
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-1.5 font-mono text-xs sm:grid-cols-4">
              {recoveryCodes.map((code) => (
                <code key={code} className="rounded bg-card px-2 py-1 text-center border border-border">
                  {code}
                </code>
              ))}
            </div>
          </div>
        )}

        {!enabled && !setupData && statusQuery.isSuccess && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Use Google Authenticator, 1Password, Authy, or any TOTP app.
            </p>
            <Button type="button" size="sm" isLoading={busy} onClick={() => void startSetup()}>
              Enable 2FA
            </Button>
          </div>
        )}

        {setupData && (
          <form onSubmit={(e) => void confirmSetup(e)} className="space-y-3 rounded-lg border border-border bg-secondary/30 p-3">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <div className="mx-auto flex shrink-0 flex-col items-center gap-2 sm:mx-0">
                <div className="rounded-lg border border-border bg-white p-3">
                  <QRCodeSVG
                    value={setupData.otpauth_uri}
                    size={168}
                    level="M"
                    marginSize={0}
                    title="Scan this QR code with your authenticator app"
                  />
                </div>
                <p className="text-center text-[11px] text-muted-foreground">
                  Scan with Google Authenticator, 1Password, Authy, or any TOTP app
                </p>
              </div>
              <div className="min-w-0 flex-1 space-y-3">
                <div className="space-y-1">
                  <p className="text-xs font-semibold">1. Scan the QR code, or enter the secret manually</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="break-all rounded border border-border bg-card px-2 py-1 font-mono text-xs">
                      {setupData.secret}
                    </code>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => void copyText(setupData.secret, "Secret key")}
                      className="gap-1"
                    >
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      Copy secret
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => void copyText(setupData.otpauth_uri, "otpauth URI")}
                      className="gap-1"
                    >
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      Copy otpauth URI
                    </Button>
                  </div>
                  <p className="break-all font-mono text-[11px] text-muted-foreground">{setupData.otpauth_uri}</p>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-[12rem] flex-1">
                    <Input
                      label="2. Enter 6-digit verification code"
                      inputMode="numeric"
                      placeholder="123456"
                      value={confirmCode}
                      onChange={(e) => setConfirmCode(e.target.value)}
                      required
                    />
                  </div>
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setSetupData(null)}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" isLoading={busy} disabled={!confirmCode.trim()}>
                    Confirm & Enable
                  </Button>
                </div>
              </div>
            </div>
          </form>
        )}

        {enabled && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                Recovery codes remaining: <strong className="text-foreground">{remaining}</strong>
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setShowDisable((v) => !v)}
              >
                {showDisable ? "Cancel" : "Disable 2FA"}
              </Button>
            </div>
            {showDisable && (
              <form onSubmit={(e) => void disableMfa(e)} className="grid gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 sm:grid-cols-2">
                <Input
                  type="password"
                  label="Current password"
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                  required
                />
                <Input
                  label="Authenticator or recovery code"
                  placeholder="123456"
                  value={disableCode}
                  onChange={(e) => setDisableCode(e.target.value)}
                  required
                />
                <div className="flex justify-end sm:col-span-2">
                  <Button type="submit" size="sm" variant="destructive" isLoading={busy}>
                    Disable 2FA
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
