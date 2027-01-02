import { ProjectSpinner } from "../components/ui/ProjectSpinner";
import { ProjectEmptyState } from "../components/ui/ProjectEmptyState";
import { SelectBox } from "../components/ui/SelectBox";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  GitBranch,
  LayoutTemplate,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useWorkspace } from "../context/WorkspaceContext";
import { useAuth } from "../context/AuthContext";
import { request, api } from "../lib/api";
import { FormOptions } from "../components/FormOptions";
import { WorkflowValidatorsPanel } from "../components/settings/WorkflowValidatorsPanel";
import { Button } from "../components/ui/Button";
import { control } from "../components/CustomFields";
import { useToast } from "../components/ui/Toast";
import { useConfiguration } from "../context/useConfiguration";
import {
  useWorkflow,
  type Column,
  type Workflow,
} from "../context/useWorkflow";
import {
  categoryBucket,
  categoryColorClass,
  workflowCategories,
} from "../lib/workflowCategories";
import { cn } from "../lib/utils";

function newColumnId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // Self-hosted HTTP deployments still support getRandomValues.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function WorkflowSettings() {
  const { currentProject, currentWorkspace } = useWorkspace();
  const q = useWorkflow();
  if (!currentProject || !currentWorkspace) return <ProjectEmptyState />;
  if (q.isError && !q.data) {
    return (
      <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
        Could not load workflow settings.{" "}
        <button type="button" className="underline" onClick={() => void q.refetch()}>
          Retry
        </button>
      </p>
    );
  }
  if (!q.data) return <ProjectSpinner size="sm" message="Loading workflow settings." />;
  return (
    <WorkflowEditor
      key={`${currentProject.id}-${q.data.revision}`}
      initial={q.data}
      project={currentProject.id}
      ws={currentWorkspace.id}
      name={currentProject.name}
    />
  );
}

function WorkflowEditor({
  initial,
  project,
  ws,
  name,
}: {
  initial: Workflow;
  project: string;
  ws: string;
  name: string;
}) {
  const [draft, set] = useState(initial);
  const [destinations, replace] = useState<Record<string, string>>({});
  const [review, preview] = useState(false);
  const [busy, pending] = useState(false);
  const configuration = useConfiguration();
  const cfg = configuration.data?.configuration;
  const [appliedTemplate, setAppliedTemplate] = useState("");
  const client = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const members = useQuery({
    queryKey: ["workflow-members", user?.id, ws],
    queryFn: () => api.workspaces.members(ws),
    enabled: initial.admin,
  });

  const removed = initial.columns.filter(
    (c) => !draft.columns.some((k) => k.id === c.id),
  );
  const removedWithIssues = removed.filter((c) => c.issues > 0);
  const needsDestination = removedWithIssues.some(
    (column) => !draft.columns.some((target) => target.id === destinations[column.id]),
  );

  function applyTemplate(templateName: string) {
    const template = cfg?.templates.find((item) => item.name === templateName);
    if (!template) return;
    // Reserve exact matches first so reordering columns in the same category preserves their issues.
    const matches = template.columns.map((column) =>
      draft.columns.find((old) => old.name === column.name && old.category === column.category),
    );
    const used = new Set(matches.map((column) => column?.id));
    const next = template.columns.map((column, index) => {
      const old =
        matches[index] ??
        draft.columns.find((item) => item.category === column.category && !used.has(item.id));
      const id = old?.id ?? newColumnId();
      used.add(id);
      return { ...column, id, issues: old?.issues ?? 0 };
    });
    const ids = new Map(next.map((column) => [column.name, column.id]));
    const transitions: string[][] = [];
    for (const [from, to] of template.transitions ?? []) {
      const source = ids.get(from);
      const target = ids.get(to);
      if (!source || !target) {
        toast("This template references a missing workflow column.", "error");
        return;
      }
      transitions.push([source, target]);
    }
    set({
      ...draft,
      columns: next,
      transitions,
      sprints: template.sprints,
      form: template.form ?? { types: [], priorities: [], hidden_fields: [] },
    });
    replace({});
    setAppliedTemplate(templateName);
    preview(false);
  }

  function columns(next: Column[]) {
    set({
      ...draft,
      columns: next,
      transitions: draft.transitions.filter((edge) =>
        edge.every((id) => next.some((c) => c.id === id)),
      ),
    });
    preview(false);
  }

  async function save() {
    pending(true);
    try {
      await request(`/projects/${project}/workflow`, {
        method: "PUT",
        body: JSON.stringify({
          ...draft,
          replacements: Object.fromEntries(
            removedWithIssues.map((column) => [column.id, destinations[column.id]]),
          ),
        }),
      });
      await Promise.all([
        client.invalidateQueries({ queryKey: ["project-workflow", project] }),
        client.invalidateQueries({ queryKey: ["board-issues"] }),
        client.invalidateQueries({ queryKey: ["workflow-settings"] }),
        client.invalidateQueries(),
      ]);
      toast("Project workflow published. Board columns updated.", "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Publish failed", "error");
    } finally {
      pending(false);
    }
  }

  const moveColumn = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draft.columns.length) return;
    const next = [...draft.columns];
    [next[index], next[target]] = [next[target], next[index]];
    columns(next);
  };

  return (
    <section className="workflow-editor min-w-0 space-y-5 rounded-xl border border-border/70 bg-card p-5 shadow-[var(--shadow-sm)]">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 pb-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            {name} workflow
          </h2>
          <p className="text-xs text-muted-foreground">
            Configure board columns, status transitions, sprint support, and workflow permissions.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="rounded-full bg-secondary px-2.5 py-1 font-medium text-muted-foreground">
            {draft.columns.length} {draft.columns.length === 1 ? "column" : "columns"}
          </span>
          {!initial.editable ? (
            <span className="rounded-full border border-border bg-muted px-2.5 py-1 font-medium text-muted-foreground">
              Read-only
            </span>
          ) : null}
        </div>
      </header>

      <fieldset
        disabled={!initial.editable || busy}
        className="min-w-0 space-y-5"
        onChange={() => preview(false)}
      >
        {/* Organization Template Picker */}
        <div className="rounded-lg border border-border/70 bg-secondary/25 p-3.5">
          <label className="flex flex-col gap-2 text-sm font-medium text-foreground sm:flex-row sm:items-center sm:justify-between">
            <span className="inline-flex items-center gap-2">
              <LayoutTemplate className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Apply organization template
            </span>
            <div className="w-full sm:w-64">
              <SelectBox
                fullWidth
                value={appliedTemplate}
                disabled={!cfg?.templates.length}
                onChange={(event) => applyTemplate(event.target.value)}
              >
                <option value="" disabled>
                  {configuration.isPending
                    ? "Loading templates..."
                    : cfg && !cfg.templates.length
                      ? "No published templates"
                      : "Choose template"}
                </option>
                {cfg?.templates.map((template) => (
                  <option key={template.name} value={template.name}>
                    {template.name}
                  </option>
                ))}
              </SelectBox>
            </div>
          </label>
          {configuration.isError && (
            <p role="alert" className="mt-2 text-xs text-destructive">
              Could not load templates.{" "}
              <button type="button" className="underline" onClick={() => void configuration.refetch()}>
                Retry
              </button>
            </p>
          )}
          {appliedTemplate && (
            <p role="status" className="mt-2 rounded-md bg-primary/10 px-3 py-2 text-xs font-medium text-primary">
              {appliedTemplate} applied to the draft. Preview and publish to update this project.
            </p>
          )}
        </div>

        {/* Columns List */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Board columns</h3>
              <p className="text-xs text-muted-foreground">
                Columns appear on the board after you Preview and Publish this workflow.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() =>
                columns([
                  ...draft.columns,
                  {
                    id: newColumnId(),
                    name: "New column",
                    category: workflowCategories(cfg)[0]?.name ?? "Todo",
                    issues: 0,
                  },
                ])
              }
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Add column
            </Button>
          </div>

          <div className="space-y-2.5">
            {draft.columns.map((c, i) => {
              const dotClass = categoryColorClass(categoryBucket(c.category, cfg));
              return (
                <div
                  key={c.id}
                  className="rounded-lg border border-border/75 bg-background/60 p-3 transition-colors hover:border-border"
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                      <span className={cn("h-2.5 w-2.5 rounded-full shrink-0", dotClass)} />
                      <span>Column {i + 1}</span>
                      <span className="rounded-full bg-secondary px-2 py-0.5 tabular-nums text-[11px]">
                        {c.issues} {c.issues === 1 ? "issue" : "issues"}
                      </span>
                    </div>
                  </div>

                  <div className="workflow-column-row">
                    <label>
                      Column name
                      <input
                        aria-label="Column name"
                        className={control}
                        value={c.name}
                        onChange={(e) =>
                          columns(
                            draft.columns.map((v) =>
                              v.id === c.id ? { ...v, name: e.target.value } : v,
                            ),
                          )
                        }
                      />
                    </label>
                    <label>
                      Category
                      <SelectBox
                        fullWidth
                        aria-label="Column category"
                        value={c.category}
                        onChange={(e) =>
                          columns(
                            draft.columns.map((v) =>
                              v.id === c.id ? { ...v, category: e.target.value } : v,
                            ),
                          )
                        }
                      >
                        {workflowCategories(cfg).map((v) => (
                          <option key={v.name} value={v.name}>
                            {v.name}
                          </option>
                        ))}
                      </SelectBox>
                    </label>
                    <label>
                      WIP limit
                      <input
                        type="number"
                        min={1}
                        aria-label="WIP limit"
                        placeholder="No limit"
                        title="Optional WIP limit"
                        className={control}
                        value={c.wip_limit ?? ""}
                        onChange={(e) => {
                          const raw = e.target.value;
                          const val = raw === "" ? null : Math.max(1, Number(raw));
                          columns(
                            draft.columns.map((v) =>
                              v.id === c.id ? { ...v, wip_limit: val } : v,
                            ),
                          );
                        }}
                      />
                    </label>
                    <div className="flex items-end gap-1">
                      <button
                        type="button"
                        className="grid h-10 w-10 place-items-center rounded-md border border-input bg-card text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40"
                        aria-label="Move column earlier"
                        title="Move column earlier"
                        disabled={i === 0}
                        onClick={() => moveColumn(i, -1)}
                      >
                        <ArrowUp className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="grid h-10 w-10 place-items-center rounded-md border border-input bg-card text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40"
                        aria-label="Move column later"
                        title="Move column later"
                        disabled={i === draft.columns.length - 1}
                        onClick={() => moveColumn(i, 1)}
                      >
                        <ArrowDown className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="grid h-10 w-10 place-items-center rounded-md border border-input bg-card text-muted-foreground transition-colors hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive"
                        aria-label="Remove column"
                        title="Remove column"
                        onClick={() =>
                          columns(draft.columns.filter((v) => v.id !== c.id))
                        }
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Removed Column Issue Migration */}
        {removedWithIssues.length > 0 && (
          <div className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/[0.06] p-3.5">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                Reassign issues from removed columns
              </h3>
              <p className="text-xs text-muted-foreground">
                Choose a destination column for existing issues before publishing.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {removedWithIssues.map((c) => (
                <label className="block space-y-1 text-sm font-medium" key={c.id}>
                  <span>
                    Move {c.issues} issues from {c.name} to
                  </span>
                  <SelectBox
                    fullWidth
                    value={destinations[c.id] ?? ""}
                    onChange={(e) =>
                      replace({ ...destinations, [c.id]: e.target.value })
                    }
                  >
                    <option value="">Choose destination</option>
                    {draft.columns.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </SelectBox>
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Workflow Rules & Options */}
        <div className="space-y-3">
          <details className="rounded-lg border border-border/70 bg-secondary/20 p-3.5">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-foreground">
              <span className="inline-flex items-center gap-2">
                <GitBranch className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                Allowed transitions
              </span>
              <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                {draft.transitions.length || "All"}
              </span>
            </summary>
            <div className="mt-3 space-y-3 border-t border-border/60 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  Select individual transitions to restrict moves. Leave all unchecked to allow any move.
                </p>
                {draft.transitions.length > 0 && (
                  <button
                    type="button"
                    className="text-xs font-medium text-primary underline"
                    onClick={() => set({ ...draft, transitions: [] })}
                  >
                    Allow all transitions
                  </button>
                )}
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {draft.columns.flatMap((a) =>
                  draft.columns
                    .filter((b) => a.id !== b.id)
                    .map((b) => {
                      const on = draft.transitions.some(
                        ([x, y]) => x === a.id && y === b.id,
                      );
                      return (
                        <label
                          key={a.id + b.id}
                          className={cn(
                            "flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors",
                            on
                              ? "border-primary/50 bg-primary/10 text-foreground"
                              : "border-border/60 bg-card text-muted-foreground hover:border-border hover:text-foreground",
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() =>
                              set({
                                ...draft,
                                transitions: on
                                  ? draft.transitions.filter(
                                      ([x, y]) => x !== a.id || y !== b.id,
                                    )
                                  : [...draft.transitions, [a.id, b.id]],
                              })
                            }
                          />
                          <span className="truncate">{a.name}</span>
                          <ArrowRight className="h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />
                          <span className="truncate">{b.name}</span>
                        </label>
                      );
                    }),
                )}
              </div>
            </div>
          </details>

          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border/70 bg-secondary/20 p-3.5">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={draft.sprints}
              onChange={(e) => set({ ...draft, sprints: e.target.checked })}
            />
            <span className="space-y-0.5">
              <span className="block text-sm font-medium text-foreground">Enable sprints</span>
              <span className="block text-xs text-muted-foreground">
                Show backlog and sprint planning views for this project.
              </span>
            </span>
          </label>

          {cfg?.allow_form_overrides && (
            <div className="rounded-lg border border-border/70 bg-secondary/20 p-3.5">
              <FormOptions
                cfg={cfg}
                value={draft.form}
                change={(form) => set({ ...draft, form })}
              />
            </div>
          )}

          {initial.admin && (
            <details className="rounded-lg border border-border/70 bg-secondary/20 p-3.5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-foreground">
                <span className="inline-flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  Delegated workflow administrators
                </span>
                <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                  {draft.delegates.length}
                </span>
              </summary>
              <div className="mt-3 space-y-2.5 border-t border-border/60 pt-3">
                <p className="text-xs text-muted-foreground">
                  Enable delegation in organization templates to grant these members workflow access.
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {members.data
                    ?.filter((m) => m.role === "Member")
                    .map((m) => (
                      <label
                        key={m.user_id}
                        className="flex cursor-pointer items-center gap-2 rounded-md border border-border/60 bg-card px-2.5 py-1.5 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={draft.delegates.includes(m.user_id)}
                          onChange={(e) =>
                            set({
                              ...draft,
                              delegates: e.target.checked
                                ? [...draft.delegates, m.user_id]
                                : draft.delegates.filter((id) => id !== m.user_id),
                            })
                          }
                        />
                        <span className="truncate">{m.name}</span>
                      </label>
                    ))}
                </div>
              </div>
            </details>
          )}
        </div>

        {/* Review & Publish Footer */}
        {review && (
          <div className="rounded-lg border border-primary/40 bg-primary/5 p-3.5 text-sm">
            <p className="font-medium text-foreground">
              {draft.columns.map((c) => c.name).join(" → ")}. Publishing affects this project and
              moves {removed.reduce((n, c) => n + c.issues, 0)} issues.
            </p>
          </div>
        )}

        {initial.editable && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/60 pt-4">
            {review && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => preview(false)}
              >
                Back to editing
              </Button>
            )}
            <Button
              disabled={busy || needsDestination}
              onClick={() => (review ? void save() : preview(true))}
            >
              {review ? "Publish workflow" : "Preview workflow"}
            </Button>
          </div>
        )}
      </fieldset>
      <WorkflowValidatorsPanel
        projectId={project}
        columns={draft.columns}
        isAdmin={initial.admin}
      />
    </section>
  );
}
