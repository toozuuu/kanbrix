import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, ShieldCheck, Trash2 } from "lucide-react";
import { request } from "../../lib/api/client";
import type { Column } from "../../context/useWorkflow";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { SelectBox } from "../ui/SelectBox";
import { useToast } from "../ui/Toast";

interface TransitionRule {
  id: string;
  from_status_id?: string | null;
  to_status_id: string;
  require_assignee: boolean;
  require_resolution: boolean;
  require_description: boolean;
  require_comment: boolean;
  post_set_resolution?: string | null;
  enabled: boolean;
}

interface FilterSub {
  id: string;
  name: string;
  query: string;
  cadence: "daily" | "weekly";
  enabled: boolean;
  last_sent_at?: string | null;
}

export function WorkflowValidatorsPanel({
  projectId,
  columns,
  isAdmin,
}: {
  projectId: string;
  columns: Column[];
  isAdmin: boolean;
}) {
  const client = useQueryClient();
  const { toast } = useToast();

  const [fromStatus, setFromStatus] = useState("");
  const [toStatus, setToStatus] = useState(columns[columns.length - 1]?.id ?? "");
  const [reqAssignee, setReqAssignee] = useState(true);
  const [reqResolution, setReqResolution] = useState(false);
  const [reqDesc, setReqDesc] = useState(false);
  const [reqComment, setReqComment] = useState(false);
  const [postResolution, setPostResolution] = useState("");

  const [subName, setSubName] = useState("");
  const [subQuery, setSubQuery] = useState("priority:high ORDER BY due_date ASC");
  const [subCadence, setSubCadence] = useState<"daily" | "weekly">("daily");

  const rules = useQuery({
    queryKey: ["transition-rules", projectId],
    queryFn: () => request<TransitionRule[]>(`/projects/${projectId}/transition-rules`),
    enabled: Boolean(projectId),
  });

  const subs = useQuery({
    queryKey: ["filter-subscriptions", projectId],
    queryFn: () => request<FilterSub[]>(`/projects/${projectId}/filter-subscriptions`),
    enabled: Boolean(projectId),
  });

  const addRule = useMutation({
    mutationFn: () =>
      request(`/projects/${projectId}/transition-rules`, {
        method: "POST",
        body: JSON.stringify({
          from_status_id: fromStatus || null,
          to_status_id: toStatus,
          require_assignee: reqAssignee,
          require_resolution: reqResolution,
          require_description: reqDesc,
          require_comment: reqComment,
          post_set_resolution: postResolution.trim() || null,
        }),
      }),
    onSuccess: () => {
      setPostResolution("");
      void client.invalidateQueries({ queryKey: ["transition-rules", projectId] });
      toast("Workflow transition rule saved", "success");
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  const removeRule = useMutation({
    mutationFn: (id: string) =>
      request(`/projects/${projectId}/transition-rules/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["transition-rules", projectId] });
      toast("Transition rule removed", "success");
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  const addSub = useMutation({
    mutationFn: () =>
      request(`/projects/${projectId}/filter-subscriptions`, {
        method: "POST",
        body: JSON.stringify({ name: subName.trim(), query: subQuery.trim(), cadence: subCadence }),
      }),
    onSuccess: () => {
      setSubName("");
      void client.invalidateQueries({ queryKey: ["filter-subscriptions", projectId] });
      toast("Filter subscription created", "success");
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  const removeSub = useMutation({
    mutationFn: (id: string) =>
      request(`/projects/${projectId}/filter-subscriptions/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["filter-subscriptions", projectId] });
      toast("Filter subscription deleted", "success");
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  const statusName = (id?: string | null) =>
    id ? (columns.find((c) => c.id === id)?.name ?? "Status") : "Any status";

  return (
    <div className="mt-6 space-y-6">
      <section className="space-y-4 rounded-xl border border-border bg-card p-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-foreground">
            Workflow Transition Validators &amp; Post-Functions
          </h3>
        </div>
        <p className="text-xs text-muted-foreground">
          Enforce server-side requirements before an issue can move into a status, and automatically set a resolution upon transition.
        </p>

        {isAdmin && columns.length > 0 && (
          <div className="space-y-3 rounded-lg border border-border/70 bg-secondary/20 p-3">
            <div className="grid gap-2 sm:grid-cols-3">
              <SelectBox
                fullWidth
                aria-label="From status"
                value={fromStatus}
                onChange={(e) => setFromStatus(e.target.value)}
              >
                <option value="">From: Any status</option>
                {columns.map((c) => (
                  <option key={c.id} value={c.id}>
                    From: {c.name}
                  </option>
                ))}
              </SelectBox>
              <SelectBox
                fullWidth
                aria-label="To status"
                value={toStatus}
                onChange={(e) => setToStatus(e.target.value)}
              >
                {columns.map((c) => (
                  <option key={c.id} value={c.id}>
                    To: {c.name}
                  </option>
                ))}
              </SelectBox>
              <Input
                aria-label="Post-function set resolution"
                placeholder="Auto-set resolution (e.g. Done)"
                value={postResolution}
                onChange={(e) => setPostResolution(e.target.value)}
              />
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-foreground">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={reqAssignee}
                  onChange={(e) => setReqAssignee(e.target.checked)}
                />
                Require assignee
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={reqResolution}
                  onChange={(e) => setReqResolution(e.target.checked)}
                />
                Require resolution
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={reqDesc}
                  onChange={(e) => setReqDesc(e.target.checked)}
                />
                Require description
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={reqComment}
                  onChange={(e) => setReqComment(e.target.checked)}
                />
                Require comment
              </label>
              <Button
                type="button"
                size="xs"
                className="ml-auto"
                disabled={!toStatus || addRule.isPending}
                onClick={() => addRule.mutate()}
              >
                Add transition rule
              </Button>
            </div>
          </div>
        )}

        <div className="space-y-2">
          {(rules.data ?? []).length === 0 ? (
            <p className="text-xs text-muted-foreground">No transition validators configured yet.</p>
          ) : (
            (rules.data ?? []).map((rule) => (
              <div
                key={rule.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2 text-xs"
              >
                <div className="space-y-0.5">
                  <p className="font-semibold text-foreground">
                    {statusName(rule.from_status_id)} → {statusName(rule.to_status_id)}
                  </p>
                  <p className="text-muted-foreground">
                    {[
                      rule.require_assignee && "Require assignee",
                      rule.require_resolution && "Require resolution",
                      rule.require_description && "Require description",
                      rule.require_comment && "Require comment",
                      rule.post_set_resolution && `Auto-set resolution: ${rule.post_set_resolution}`,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "No constraints"}
                  </p>
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    aria-label="Delete transition rule"
                    onClick={() => removeRule.mutate(rule.id)}
                    className="rounded p-1 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-border bg-card p-4">
        <div className="flex items-center gap-2">
          <BellRing className="h-4 w-4 text-primary" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-foreground">
            Saved Filter Digest Subscriptions (JQL)
          </h3>
        </div>
        <p className="text-xs text-muted-foreground">
          Subscribe to recurring digests using JQL queries (supports <code>status WAS &quot;In Review&quot;</code>, <code>status CHANGED</code>, <code>points:&gt;=5</code>, and <code>ORDER BY due_date ASC</code>).
        </p>

        <div className="grid gap-2 sm:grid-cols-4">
          <Input
            aria-label="Subscription name"
            placeholder="e.g. Overdue High-Priority Bugs"
            value={subName}
            onChange={(e) => setSubName(e.target.value)}
          />
          <Input
            aria-label="JQL query"
            placeholder='priority:high status CHANGED ORDER BY due_date ASC'
            value={subQuery}
            onChange={(e) => setSubQuery(e.target.value)}
            className="sm:col-span-2"
          />
          <div className="flex gap-2">
            <SelectBox
              aria-label="Digest cadence"
              value={subCadence}
              onChange={(e) => setSubCadence(e.target.value as "daily" | "weekly")}
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </SelectBox>
            <Button
              type="button"
              size="sm"
              disabled={!subName.trim() || addSub.isPending}
              onClick={() => addSub.mutate()}
            >
              Subscribe
            </Button>
          </div>
        </div>

        <div className="space-y-2">
          {(subs.data ?? []).length === 0 ? (
            <p className="text-xs text-muted-foreground">No filter subscriptions yet.</p>
          ) : (
            (subs.data ?? []).map((sub) => (
              <div
                key={sub.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-semibold text-foreground">{sub.name}</span>{" "}
                  <span className="rounded bg-secondary px-1.5 py-0.5 capitalize text-muted-foreground">
                    {sub.cadence}
                  </span>
                  <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                    {sub.query || "(all project issues)"}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`Delete subscription ${sub.name}`}
                  onClick={() => removeSub.mutate(sub.id)}
                  className="rounded p-1 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
