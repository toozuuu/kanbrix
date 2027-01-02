import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type AutomationRule, api } from "../lib/api";
import { request } from "../lib/api/client";
import type { AutomationExecution } from "../types";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { SelectBox } from "./ui/SelectBox";

type Version = { id: number; definition: AutomationRule; created_at: string };
type StepTrace = { step_id: string; kind: string; outcome: string; at: string };
type Trace = {
  decision: string;
  action: string;
  due: string;
  within_business_hours?: boolean;
  timezone?: string;
  missing: string[];
  step_trace?: StepTrace[];
};
type TemplateDef = { id: string; name: string; description: string; definition: AutomationRule & { steps?: unknown[] } };
function editable(rule: AutomationRule & { steps?: unknown[] }) {
  const { name, trigger, conditions, action_type, action_config, steps } = rule;
  return { name, trigger, conditions: conditions ?? {}, action_type, action_config, ...(steps ? { steps } : {}) };
}
const format = (value: unknown) => JSON.stringify(value, null, 2);
export function AutomationStudio({
  workspace,
  rule,
  history,
}: {
  workspace: string;
  rule: AutomationRule;
  history: AutomationExecution[];
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => format(editable(rule)));
  const [sample, setSample] = useState(() =>
    format({
      trigger: rule.trigger,
      priority: "urgent",
      type: "bug",
      labels: [],
      resolved: false,
      at: new Date().toISOString(),
    }),
  );
  const client = useQueryClient();
  let parsed: AutomationRule | undefined;
  try {
    const data = JSON.parse(draft);
    if (
      typeof data?.name === "string" &&
      typeof data.trigger === "string" &&
      typeof data.action_type === "string" &&
      data.action_config &&
      typeof data.action_config === "object" &&
      !Array.isArray(data.action_config) &&
      (!data.conditions || Object.values(data.conditions).every((v) => typeof v === "string"))
    )
      parsed = data;
  } catch {
    /* The JSON editor may have incomplete input. */
  }
  const edit = (changes: Partial<AutomationRule>) => {
    if (!parsed) return;
    setDraft(format(editable({ ...parsed, ...changes })));
    preview.reset();
  };
  const condition = (key: string, value: string) => {
    const next = { ...parsed?.conditions };
    if (value) next[key] = value;
    else delete next[key];
    edit({ conditions: next });
  };
  const url = `/workspaces/${workspace}/automations`;
  const [showTemplates, setShowTemplates] = useState(false);
  const versions = useQuery({
    queryKey: ["automation-versions", workspace, rule.id],
    enabled: open,
    queryFn: () => request<Version[]>(`${url}/${rule.id}/versions`),
  });
  const templates = useQuery({
    queryKey: ["automation-templates", workspace],
    enabled: open && showTemplates,
    queryFn: () => request<TemplateDef[]>(`${url}/templates`),
  });
  const [compareCsv, setCompareCsv] = useState<string | null>(null);
  const preview = useMutation({
    mutationFn: async () => {
      const input = JSON.parse(sample);
      const draftDef = { ...JSON.parse(draft), enabled: false };
      const simulate = (definition: unknown) =>
        request<Trace>(`${url}/preview`, { method: "POST", body: JSON.stringify({ definition, sample: input }) });
      const traces = await Promise.all([simulate(rule), simulate(draftDef)]);
      try {
        const cmp = await request<{ csv_export: string }>(`${url}/compare`, {
          method: "POST",
          body: JSON.stringify({ active: editable(rule), draft: draftDef, samples: [input] }),
        });
        setCompareCsv(cmp.csv_export);
      } catch {
        setCompareCsv(null);
      }
      return traces;
    },
  });
  const save = useMutation({
    mutationFn: async (enabled: boolean) => {
      const data = JSON.parse(draft);
      if (!data.name || !data.trigger || !data.action_type || !data.action_config)
        throw Error("Supply a complete rule definition");
      return api.automations.update(workspace, rule.id, { ...editable(data), enabled });
    },
    onSuccess: async () => {
      await Promise.all([client.invalidateQueries({ queryKey: ["workspace-automations"] }), versions.refetch()]);
      preview.reset();
    },
  });
  const textStyle = "w-full rounded-md bg-muted p-2 font-mono text-xs";
  return (
    <details className="w-full text-xs" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer text-primary">Edit, compare and restore versions</summary>
      {open && (
        <div className="space-y-3 py-3">
          {parsed ? (
            <>
              <ol className="flex flex-wrap gap-2">
                {[
                  parsed.trigger,
                  parsed.conditions?.match === "any" ? "Any condition" : "All conditions",
                  `${parsed.conditions?.delay_minutes ?? 0} min`,
                  parsed.action_type,
                ].map((step, i) => (
                  <li className="rounded-md border border-border px-2 py-1" key={step}>
                    {i + 1}. {step}
                  </li>
                ))}
              </ol>
              <div className="grid gap-3 sm:grid-cols-3">
                <Input label="Draft name" value={parsed.name} onChange={(e) => edit({ name: e.target.value })} />
                <label>
                  Event
                  <SelectBox
                    value={parsed.trigger}
                    onChange={(e) => edit({ trigger: e.target.value as AutomationRule["trigger"] })}
                  >
                    <option value="issue.created">Issue created</option>
                    <option value="issue.status_changed">Status changed</option>
                    {parsed.trigger === "schedule" && <option value="schedule">Schedule</option>}
                  </SelectBox>
                </label>
                <label>
                  Condition group
                  <SelectBox
                    value={parsed.conditions?.match ?? "all"}
                    onChange={(e) => condition("match", e.target.value)}
                  >
                    <option value="all">All</option>
                    <option value="any">Any</option>
                  </SelectBox>
                </label>
                {["priority", "type", "label", "assignee_id", "delay_minutes"].map((k) => (
                  <Input
                    key={k}
                    label={k.replace("_", " ")}
                    value={parsed?.conditions?.[k] ?? ""}
                    onChange={(e) => condition(k, e.target.value)}
                  />
                ))}
              </div>
            </>
          ) : (
            <p role="alert">Complete the draft definition to enable visual editing.</p>
          )}
          {history.length > 0 && (
            <div className="space-y-1">
              <label>
                Recorded execution
                <SelectBox
                  value=""
                  onChange={(e) => {
                    const event = history.find((item) => String(item.id) === e.target.value);
                    if (!event) return;
                    setSample(format({ ...event.sample, trigger: event.trigger, at: event.created_at }));
                    preview.reset();
                  }}
                >
                  <option value="" disabled>
                    Load recorded trigger and clock
                  </option>
                  {history.map((item) => (
                    <option key={item.id} value={item.id}>
                      {new Date(item.created_at).toLocaleString()} · {item.trigger} · {item.status}
                      {item.sample ? " · Saved fields" : ""}
                    </option>
                  ))}
                </SelectBox>
              </label>
              <p>
                Saved fields capture the values evaluated by the worker. Older logs supply only the trigger and
                execution time. Enter any missing fields before comparing rules.
              </p>
            </div>
          )}
          <p>
            Loading a version only changes the local draft. Saving paused stops this rule. Publishing makes the draft
            active.
          </p>
          {versions.error && <p role="alert">{versions.error.message}</p>}
          <div className="flex flex-wrap gap-2">
            {!showTemplates && (
              <Button type="button" size="xs" variant="outline" onClick={() => setShowTemplates(true)}>
                Browse templates
              </Button>
            )}
            {templates.data?.map((tpl) => (
              <Button
                type="button"
                size="xs"
                variant="outline"
                key={tpl.id}
                onClick={() => {
                  setDraft(format(editable(tpl.definition)));
                  preview.reset();
                }}
              >
                Template: {tpl.name}
              </Button>
            ))}
            {versions.data?.map((v) => (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                key={v.id}
                onClick={() => {
                  setDraft(format(editable(v.definition)));
                  preview.reset();
                }}
              >
                Load #{v.id} · {new Date(v.created_at).toLocaleString()}
              </Button>
            ))}
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <label>
              Draft JSON
              <textarea
                className={textStyle}
                rows={12}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  preview.reset();
                }}
              />
            </label>
            <label>
              Sample event and clock
              <textarea
                className={textStyle}
                rows={12}
                value={sample}
                onChange={(e) => {
                  setSample(e.target.value);
                  preview.reset();
                }}
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              type="button"
              variant="outline"
              disabled={preview.isPending}
              onClick={() => preview.mutate()}
            >
              Compare without running
            </Button>
            <Button
              size="sm"
              type="button"
              variant="secondary"
              disabled={save.isPending}
              onClick={() => save.mutate(false)}
            >
              Save paused
            </Button>
            <Button size="sm" type="button" disabled={save.isPending} onClick={() => save.mutate(true)}>
              Publish draft
            </Button>
          </div>
          {preview.data?.map((t, index) => (
            <div key={index === 0 ? "saved" : "draft"} className="space-y-1">
              <p>
                <strong>{index === 0 ? "Saved" : "Draft"}</strong> · {t.decision} · {t.action} · {t.due}
                {t.timezone ? ` · ${t.timezone} (${t.within_business_hours ? "business hours" : "off hours"})` : ""}
                {t.missing.length > 0 && ` · Missing ${t.missing.join(", ")}`}
              </p>
              {t.step_trace && t.step_trace.length > 0 && (
                <ol className="flex flex-wrap gap-1.5 pl-2 text-[11px] text-muted-foreground">
                  {t.step_trace.map((st) => (
                    <li key={`${st.step_id}-${st.outcome}`} className="rounded border border-border px-1.5 py-0.5">
                      {st.step_id} ({st.kind}): {st.outcome}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          ))}
          {compareCsv && (
            <a
              className="inline-block text-primary underline"
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(compareCsv)}`}
              download="automation-comparison.csv"
            >
              Export redacted comparison CSV
            </a>
          )}
          {(preview.error || save.error) && <p role="alert">{preview.error?.message ?? save.error?.message}</p>}
          {save.isSuccess && <p role="status">Saved {save.data.enabled ? "active" : "paused"} version.</p>}
        </div>
      )}
    </details>
  );
}
