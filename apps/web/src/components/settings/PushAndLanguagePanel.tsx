import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Globe, Trash2 } from "lucide-react";
import { useI18n } from "../../i18n/I18nContext";
import type { LocaleCode } from "../../i18n";
import { request } from "../../lib/api/client";
import { Button } from "../ui/Button";
import { SelectBox } from "../ui/SelectBox";
import { useToast } from "../ui/Toast";

interface PushConfig {
  enabled: boolean;
  vapid_public_key?: string | null;
}

interface PushSub {
  id: string;
  endpoint: string;
  user_agent?: string | null;
  created_at: string;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function PushAndLanguagePanel() {
  const { locale, setLocale, supportedLocales } = useI18n();
  const client = useQueryClient();
  const { toast } = useToast();

  const pushConfig = useQuery({
    queryKey: ["push-config"],
    queryFn: () => request<PushConfig>("/notifications/push/config"),
  });

  const subs = useQuery({
    queryKey: ["push-subscriptions"],
    queryFn: () => request<PushSub[]>("/notifications/push/subscriptions"),
  });

  const subscribe = useMutation({
    mutationFn: async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
        throw new Error("Push notifications are not supported in this browser");
      }
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        throw new Error("Browser notification permission was not granted");
      }
      const reg = await navigator.serviceWorker.register("/offline-sw.js");
      await navigator.serviceWorker.ready;
      const key = pushConfig.data?.vapid_public_key;
      if (!key) {
        throw new Error("Configure VAPID_PUBLIC_KEY on the server to enable Web Push");
      }
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(key).buffer as ArrayBuffer,
      });
      const json = sub.toJSON();
      await request("/notifications/push/subscriptions", {
        method: "POST",
        body: JSON.stringify({
          endpoint: sub.endpoint,
          p256dh: json.keys?.p256dh ?? "",
          auth: json.keys?.auth ?? "",
          user_agent: navigator.userAgent.slice(0, 180),
        }),
      });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["push-subscriptions"] });
      toast("Browser push notifications enabled", "success");
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  const removeSub = useMutation({
    mutationFn: (id: string) =>
      request(`/notifications/push/subscriptions/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["push-subscriptions"] });
      toast("Push device removed", "success");
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-xl border border-border bg-card p-5">
        <div className="flex items-center gap-2">
          <Globe className="h-4 w-4 text-primary" aria-hidden="true" />
          <h3 className="text-base font-semibold text-foreground">
            Interface Language &amp; Browser Translation
          </h3>
        </div>
        <p className="text-xs text-muted-foreground">
          Choose a built-in interface language (including RTL support for Arabic), or use your browser&apos;s native translation on any page.
        </p>
        <div className="max-w-xs">
          <SelectBox
            fullWidth
            aria-label="Interface language"
            value={locale}
            onChange={(e) => {
              setLocale(e.target.value as LocaleCode);
              toast("Interface language updated", "success");
            }}
          >
            {supportedLocales.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </SelectBox>
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
              <Bell className="h-4 w-4 text-primary" aria-hidden="true" />
              PWA Web Push Notifications
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Receive desktop and mobile alerts for @mentions, SLA breaches, CAB approvals, and on-call pages.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!pushConfig.data?.enabled || subscribe.isPending}
            onClick={() => subscribe.mutate()}
          >
            {pushConfig.data?.enabled ? "Enable on this device" : "Set VAPID_PUBLIC_KEY on server"}
          </Button>
        </div>

        {(subs.data ?? []).length > 0 && (
          <div className="divide-y divide-border/60 rounded-lg border border-border/70">
            {(subs.data ?? []).map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <span className="truncate font-mono text-muted-foreground">
                  {s.user_agent || s.endpoint}
                </span>
                <button
                  type="button"
                  aria-label="Remove push subscription"
                  onClick={() => removeSub.mutate(s.id)}
                  className="rounded p-1 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
