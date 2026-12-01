import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Webhook } from "lucide-react";
import { api, type AutomationAction, type AutomationRule, type AutomationTrigger } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { SelectBox } from "./ui/SelectBox";
import { ConfirmAction } from "./ui/ActionDialogs";
import { ProjectSpinner } from "./ui/ProjectSpinner";
import { useToast } from "./ui/Toast";

const TRIGGER_LABELS: Record<AutomationTrigger, string> = {
  "issue.created": "Issue created",
  "issue.status_changed": "Issue status changed",
};

function describeAction(rule: AutomationRule) {
  const c = rule.action_config;
  if (rule.action_type === "webhook") return `Post to “${c.destination ?? "?"}”`;
  return `Move to “${c.status ?? "?"}”${c.from_status ? ` (from “${c.from_status}”)` : ""}`;
}

/** Workspace webhook destinations and basic automation rules (Owner/Admin only). */
export function WebhookAutomationPanel({
  workspaceId,
  onDestinationsChanged,
}: {
  workspaceId: string;
  onDestinationsChanged?: () => void;
}) {
  const { user } = useAuth();
  const client = useQueryClient();
  const { toast } = useToast();
  const hooksKey = ["workspace-webhooks", user?.id, workspaceId];
  const rulesKey = ["workspace-automations", user?.id, workspaceId];
  const hooks = useQuery({ queryKey: hooksKey, queryFn: () => api.webhooks.list(workspaceId) });
  const rules = useQuery({ queryKey: rulesKey, queryFn: () => api.automations.list(workspaceId) });

  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<
    { kind: "webhook" | "rule"; id: string; name: string } | null
  >(null);

  // Webhook form
  const [hookName, setHookName] = useState("");
  const [hookUrl, setHookUrl] = useState("");
  const [hookToken, setHookToken] = useState("");

  // Rule form
  const [ruleName, setRuleName] = useState("");
  const [trigger, setTrigger] = useState<AutomationTrigger>("issue.created");
  const [action, setAction] = useState<AutomationAction>("webhook");
  const [destination, setDestination] = useState("");
  const [status, setStatus] = useState("");
  const [fromStatus, setFromStatus] = useState("");

  async function act(fn: () => Promise<unknown>, done: string, refreshHooks = false) {
    setBusy(true);
    try {
      await fn();
      await Promise.all([
        client.invalidateQueries({ queryKey: refreshHooks ? hooksKey : rulesKey }),
        // Deleting/renaming a destination can affect rules, and vice versa.
        client.invalidateQueries({ queryKey: refreshHooks ? rulesKey : hooksKey }),
      ]);
      if (refreshHooks) onDestinationsChanged?.();
      toast(done, "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Update failed", "error");
    } finally {
      setBusy(false);
    }
  }

  if ((hooks.isError && !hooks.data) || (rules.isError && !rules.data)) {
    return (
      <p role="alert" className="text-sm">
        Could not load webhooks and automations.{" "}
        <button
          type="button"
          className="underline"
          onClick={() => {
            void hooks.refetch();
            void rules.refetch();
          }}
        >
          Retry
        </button>
      </p>
    );
  }
  if (!hooks.data || !rules.data) {
    return <ProjectSpinner size="sm" message="Loading webhooks and automations." />;
  }

  const destinationNames = hooks.data.filter((h) => h.enabled).map((h) => h.name);

  async function addHook(e: React.FormEvent) {
    e.preventDefault();
    await act(
      async () => {
        await api.webhooks.create(workspaceId, {
          name: hookName.trim(),
          url: hookUrl.trim(),
          bearer_token: hookToken.trim() || undefined,
        });
        setHookName("");
        setHookUrl("");
        setHookToken("");
      },
      "Webhook destination added",
      true,
    );
  }

  async function addRule(e: React.FormEvent) {
    e.preventDefault();
    const action_config =
      action === "webhook"
        ? { destination }
        : { status: status.trim(), ...(fromStatus.trim() && trigger === "issue.status_changed" ? { from_status: fromStatus.trim() } : {}) };
    await act(
      async () => {
        await api.automations.create(workspaceId, {
          name: ruleName.trim(),
          trigger,
          action_type: action,
          action_config,
        });
        setRuleName("");
        setStatus("");
        setFromStatus("");
      },
      "Automation rule added",
    );
  }

  return (
    <section className="rounded-2xl border border-border/75 bg-card p-5 sm:p-6 space-y-6 shadow-[var(--shadow-sm)]">
      {pendingDelete && (
        <ConfirmAction
          title={pendingDelete.kind === "webhook" ? "Remove webhook destination?" : "Remove automation rule?"}
          description={`“${pendingDelete.name}” will be removed.`}
          action="Remove"
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            const target = pendingDelete;
            setPendingDelete(null);
            void act(
              () =>
                target.kind === "webhook"
                  ? api.webhooks.delete(workspaceId, target.id)
                  : api.automations.delete(workspaceId, target.id),
              "Removed",
              target.kind === "webhook",
            );
          }}
        />
      )}
      <div className="flex items-start gap-2.5">
        <Webhook className="h-5 w-5 text-primary mt-0.5 shrink-0" aria-hidden="true" />
        <div>
          <h3 className="text-base font-semibold tracking-tight text-foreground">Webhooks and automation rules</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Subscribed workspace events are sent to every enabled destination below (in addition to any
            server-configured destination). HTTPS destinations must resolve to public addresses.
          </p>
        </div>
      </div>

      <fieldset disabled={busy} className="space-y-3">
        <legend className="text-sm font-semibold">Webhook destinations</legend>
        {hooks.data.length === 0 && <p className="text-xs text-muted-foreground">No destinations yet.</p>}
        {hooks.data.map((h) => (
          <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 text-sm">
            <span className="min-w-0 break-all">
              <strong>{h.name}</strong> · {h.url} {h.has_token && <em className="text-xs">(bearer token set)</em>}
            </span>
            <span className="flex items-center gap-3">
              <label className="flex items-center gap-1 text-xs">
                <input
                  type="checkbox"
                  checked={h.enabled}
                  onChange={(e) =>
                    void act(
                      () => api.webhooks.update(workspaceId, h.id, { enabled: e.target.checked }),
                      "Destination updated",
                      true,
                    )
                  }
                />
                Enabled
              </label>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setPendingDelete({ kind: "webhook", id: h.id, name: h.name })}
              >
                Remove
              </Button>
            </span>
          </div>
        ))}
        <form onSubmit={(e) => void addHook(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <Input label="Name" value={hookName} maxLength={64} required onChange={(e) => setHookName(e.target.value)} />
          <Input
            label="HTTPS URL"
            type="url"
            value={hookUrl}
            required
            placeholder="https://hooks.example.com/kanbrix"
            onChange={(e) => setHookUrl(e.target.value)}
          />
          <Input
            label="Bearer token (optional)"
            type="password"
            autoComplete="off"
            value={hookToken}
            onChange={(e) => setHookToken(e.target.value)}
          />
          <Button type="submit" size="sm" className="sm:col-span-3 sm:w-fit">
            Add destination
          </Button>
        </form>
      </fieldset>

      <fieldset disabled={busy} className="space-y-3">
        <legend className="text-sm font-semibold">Automation rules</legend>
        {rules.data.length === 0 && <p className="text-xs text-muted-foreground">No rules yet.</p>}
        {rules.data.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 text-sm">
            <span className="min-w-0 break-words">
              <strong>{r.name}</strong> · When {TRIGGER_LABELS[r.trigger].toLowerCase()} → {describeAction(r)}
            </span>
            <span className="flex items-center gap-3">
              <label className="flex items-center gap-1 text-xs">
                <input
                  type="checkbox"
                  checked={r.enabled}
                  onChange={(e) =>
                    void act(
                      () => api.automations.update(workspaceId, r.id, { enabled: e.target.checked }),
                      "Rule updated",
                    )
                  }
                />
                Enabled
              </label>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setPendingDelete({ kind: "rule", id: r.id, name: r.name })}
              >
                Remove
              </Button>
            </span>
          </div>
        ))}
        <form onSubmit={(e) => void addRule(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
          <Input label="Rule name" value={ruleName} maxLength={100} required onChange={(e) => setRuleName(e.target.value)} />
          <label className="block text-xs font-semibold text-foreground space-y-1.5">
            <span>When</span>
            <SelectBox
              fullWidth
              aria-label="Trigger"
              value={trigger}
              onChange={(e) => setTrigger(e.target.value as AutomationTrigger)}
            >
              {(Object.keys(TRIGGER_LABELS) as AutomationTrigger[]).map((t) => (
                <option key={t} value={t}>
                  {TRIGGER_LABELS[t]}
                </option>
              ))}
            </SelectBox>
          </label>
          <label className="block text-xs font-semibold text-foreground space-y-1.5">
            <span>Then</span>
            <SelectBox
              fullWidth
              aria-label="Action"
              value={action}
              onChange={(e) => setAction(e.target.value as AutomationAction)}
            >
              <option value="webhook">Post to a webhook destination</option>
              <option value="set_status">Move issue to status</option>
            </SelectBox>
          </label>
          {action === "webhook" ? (
            <label className="block text-xs font-semibold text-foreground space-y-1.5">
              <span>Destination</span>
              <SelectBox
                fullWidth
                aria-label="Destination"
                value={destination}
                required
                onChange={(e) => setDestination(e.target.value)}
              >
                <option value="">Choose…</option>
                {destinationNames.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </SelectBox>
            </label>
          ) : (
            <>
              <Input label="Target status name" value={status} maxLength={64} required onChange={(e) => setStatus(e.target.value)} />
              {trigger === "issue.status_changed" && (
                <Input
                  label="Only if moved from (optional)"
                  value={fromStatus}
                  maxLength={64}
                  onChange={(e) => setFromStatus(e.target.value)}
                />
              )}
            </>
          )}
          <Button type="submit" size="sm" className="sm:col-span-2 sm:w-fit">
            Add rule
          </Button>
        </form>
        <p className="text-xs text-muted-foreground">
          Status names must match a status in the issue’s project. Moves made by rules can trigger further rules (up to 3 levels).
        </p>
      </fieldset>
    </section>
  );
}
