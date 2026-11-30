import { useTheme, type FontScale } from "../context/ThemeContext";
import { SelectBox } from "../components/ui/SelectBox";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../context/AuthContext";
import { useConfiguration } from "../context/useConfiguration";
import { request } from "../lib/api";
import { useMemo, useState } from "react";
import { Button } from "../components/ui/Button";
import { useToast } from "../components/ui/Toast";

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
    <Editor key={user.id} userId={user.id} initial={q.data} />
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
