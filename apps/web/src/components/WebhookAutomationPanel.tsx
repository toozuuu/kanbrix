import { useState } from "react";
import { AutomationStudio } from "./AutomationStudio";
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
  "schedule": "On a schedule",
};

function describeAction(rule: AutomationRule) {
  const c = rule.action_config ?? {};
  switch (rule.action_type) {
    case "webhook":
      return `Post to “${c.destination ?? "?"}”`;
    case "set_status":
      return `Move to “${c.status ?? "?"}”${c.from_status ? ` (from “${c.from_status}”)` : ""}`;
    case "assign_user":
      return `Assign to user “${c.assignee_id ?? c.user_id ?? "?"}”`;
    case "add_label":
      return `Add label “${c.label ?? c.label_id ?? "?"}”`;
    case "post_comment":
      return `Post comment “${(c.body ?? c.comment ?? "").slice(0, 40)}”`;
    case "notify_user":
      return `Notify user “${c.user_id ?? c.assignee_id ?? "?"}”`;
    default:
      return rule.action_type;
  }
}

function describeConditions(conditions?: Record<string, string>) {
  if (!conditions) return "";
  const parts = Object.entries(conditions)
    .filter(([, v]) => Boolean(v))
    .map(([k, v]) => `${k}=${v}`);
  return parts.length ? ` [if ${parts.join(", ")}]` : "";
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
  const execsKey = ["workspace-automation-executions", user?.id, workspaceId];
  const hooks = useQuery({ queryKey: hooksKey, queryFn: () => api.webhooks.list(workspaceId) });
  const rules = useQuery({ queryKey: rulesKey, queryFn: () => api.automations.list(workspaceId) });
  const executions = useQuery({
    queryKey: execsKey,
    queryFn: () => api.automations.executions(workspaceId),
    enabled: Boolean(api.automations?.executions),
  });
  const members = useQuery({
    queryKey: ["workspace-members", workspaceId],
    queryFn: () => api.workspaces.members(workspaceId),
    enabled: Boolean(workspaceId),
  });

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
  const [condPriority, setCondPriority] = useState("");
  const [pendingDraft,setPendingDraft]=useState(false);
  const [delay,setDelay]=useState("0");
  const [match,setMatch]=useState("all");
  const [condType, setCondType] = useState("");
  const [condLabel, setCondLabel] = useState("");
  const [action, setAction] = useState<AutomationAction>("webhook");
  const [destination, setDestination] = useState("");
  const [status, setStatus] = useState("");
  const [fromStatus, setFromStatus] = useState("");
  const [targetUserId, setTargetUserId] = useState("");
  const [targetLabel, setTargetLabel] = useState("");
  const [commentBody, setCommentBody] = useState("");
  const [notifyMessage, setNotifyMessage] = useState("");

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
    let action_config: AutomationRule["action_config"];
    switch (action) {
      case "webhook":
        action_config = { destination };
        break;
      case "set_status":
        action_config = {
          status: status.trim(),
          ...(fromStatus.trim() && trigger === "issue.status_changed"
            ? { from_status: fromStatus.trim() }
            : {}),
        };
        break;
      case "assign_user":
        action_config = { user_id: targetUserId };
        break;
      case "add_label":
        action_config = { label: targetLabel.trim() };
        break;
      case "post_comment":
        action_config = { body: commentBody.trim() };
        break;
      case "notify_user":
        action_config = {
          user_id: targetUserId,
          ...(notifyMessage.trim() ? { message: notifyMessage.trim() } : {}),
        };
        break;
    }

    const conditions: Record<string, string> = {};
    if (condPriority) conditions.priority = condPriority;
    if (condType) conditions.type = condType;
    if (condLabel.trim()) conditions.label = condLabel.trim();
    if (delay!=="0") conditions.delay_minutes=delay;
    if (match==="any") conditions.match=match;

    await act(
      async () => {
        await api.automations.create(workspaceId, {
          name: ruleName.trim(),
          enabled:!pendingDraft,
          trigger,
          ...(Object.keys(conditions).length ? { conditions } : {}),
          action_type: action,
          action_config,
        });
        setRuleName("");
        setDelay("0");
        setMatch("all");
        setPendingDraft(false);
        setCondPriority("");
        setCondType("");
        setCondLabel("");
        setStatus("");
        setFromStatus("");
        setTargetUserId("");
        setTargetLabel("");
        setCommentBody("");
        setNotifyMessage("");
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
              <strong>{r.name}</strong> · When {TRIGGER_LABELS[r.trigger].toLowerCase()}
              {describeConditions(r.conditions)} → {describeAction(r)}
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
            <AutomationStudio workspace={workspaceId} rule={r} history={executions.data?.filter(item=>item.rule_id===r.id)??[]}/>
          </div>
        ))}
        <form onSubmit={(e) => void addRule(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
          <Input label="Rule name" value={ruleName} maxLength={100} required onChange={(e) => setRuleName(e.target.value)} />
          <label className="text-xs">Match conditions<SelectBox value={match} onChange={e=>setMatch(e.target.value)}><option value="all">All</option><option value="any">Any</option></SelectBox></label>
          <Input type="number" label="Delay in minutes" min={0} max={43200} required value={delay} onChange={e=>setDelay(e.target.value)}/>
          <label className="text-xs"><input type="checkbox" checked={pendingDraft} onChange={e=>setPendingDraft(e.target.checked)}/> Create paused for simulation</label>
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
          <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg border border-border/60 bg-secondary/20 p-3">
            <label className="block text-xs font-semibold text-foreground space-y-1.5">
              <span>Condition: Priority (optional)</span>
              <SelectBox
                fullWidth
                aria-label="Condition priority"
                value={condPriority}
                onChange={(e) => setCondPriority(e.target.value)}
              >
                <option value="">Any priority</option>
                {["Lowest", "Low", "Medium", "High", "Urgent"].map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </SelectBox>
            </label>
            <label className="block text-xs font-semibold text-foreground space-y-1.5">
              <span>Condition: Type (optional)</span>
              <SelectBox
                fullWidth
                aria-label="Condition type"
                value={condType}
                onChange={(e) => setCondType(e.target.value)}
              >
                <option value="">Any type</option>
                {["Task", "Bug", "Story", "Epic"].map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </SelectBox>
            </label>
            <Input
              label="Condition: Label (optional)"
              placeholder="e.g. backend"
              value={condLabel}
              maxLength={64}
              onChange={(e) => setCondLabel(e.target.value)}
            />
          </div>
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
              <option value="assign_user">Assign to user</option>
              <option value="add_label">Add label</option>
              <option value="post_comment">Post comment</option>
              <option value="notify_user">Notify user</option>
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
          ) : action === "set_status" ? (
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
          ) : action === "assign_user" || action === "notify_user" ? (
            <>
              <label className="block text-xs font-semibold text-foreground space-y-1.5">
                <span>{action === "assign_user" ? "Assignee" : "Recipient"}</span>
                <SelectBox
                  fullWidth
                  aria-label={action === "assign_user" ? "Target assignee" : "Notification recipient"}
                  value={targetUserId}
                  required
                  onChange={(e) => setTargetUserId(e.target.value)}
                >
                  <option value="">Choose member…</option>
                  {members.data?.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.name} ({m.email})
                    </option>
                  ))}
                </SelectBox>
              </label>
              {action === "notify_user" && (
                <Input
                  label="Notification message (optional)"
                  placeholder="e.g. High-priority issue needs triage"
                  value={notifyMessage}
                  maxLength={240}
                  onChange={(e) => setNotifyMessage(e.target.value)}
                />
              )}
            </>
          ) : action === "add_label" ? (
            <Input
              label="Label name"
              placeholder="e.g. triage"
              value={targetLabel}
              maxLength={64}
              required
              onChange={(e) => setTargetLabel(e.target.value)}
            />
          ) : (
            <Input
              label="Comment text"
              placeholder="e.g. Automatically flagged for review."
              value={commentBody}
              maxLength={500}
              required
              onChange={(e) => setCommentBody(e.target.value)}
            />
          )}
          <Button type="submit" size="sm" className="sm:col-span-2 sm:w-fit">
            Add rule
          </Button>
        </form>
        <p className="text-xs text-muted-foreground">
          Status names must match a status in the issue’s project. Moves made by rules can trigger further rules (up to 3 levels).
        </p>
      </fieldset>

      <div className="space-y-2 border-t border-border/75 pt-4">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-semibold">Recent execution log</h4>
          <button
            type="button"
            className="text-xs text-primary underline"
            onClick={() => void executions.refetch()}
          >
            Refresh
          </button>
        </div>
        {executions.isPending ? (
          <p className="text-xs text-muted-foreground">Loading execution log…</p>
        ) : executions.isError ? (
          <p className="text-xs text-destructive">Could not load execution log.</p>
        ) : !executions.data?.length ? (
          <p className="text-xs text-muted-foreground">No automation executions recorded yet.</p>
        ) : (
          <div className="max-h-64 overflow-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 bg-secondary/60 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Rule</th>
                  <th className="px-3 py-2 font-medium">Trigger</th>
                  <th className="px-3 py-2 font-medium">Action</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Message</th>
                  <th className="px-3 py-2 font-medium">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {executions.data.map((exec) => (
                  <tr key={exec.id}>
                    <td className="px-3 py-2 font-medium">{exec.rule_name}</td>
                    <td className="px-3 py-2 font-mono text-[11px]">{exec.trigger}</td>
                    <td className="px-3 py-2 font-mono text-[11px]">{exec.action_type}</td>
                    <td className="px-3 py-2">
                      <span
                        className={
                          exec.status === "success" || exec.status === "succeeded"
                            ? "rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-600 dark:text-emerald-400"
                            : "rounded-full bg-destructive/15 px-2 py-0.5 font-medium text-destructive"
                        }
                      >
                        {exec.status}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">{exec.message || "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                      {new Date(exec.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
