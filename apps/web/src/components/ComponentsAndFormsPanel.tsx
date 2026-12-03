import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Boxes, ClipboardList, Copy, ExternalLink, Plus, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import type { IntakeForm, ProjectComponent } from "../types";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { SelectBox } from "./ui/SelectBox";
import { ProjectSpinner } from "./ui/ProjectSpinner";
import { useToast } from "./ui/Toast";
import { cn, copyTextToClipboard } from "../lib/utils";

interface ComponentsAndFormsPanelProps {
  projectId: string;
  workspaceId?: string;
}

export function ComponentsAndFormsPanel({ projectId, workspaceId }: ComponentsAndFormsPanelProps) {
  const client = useQueryClient();
  const { toast } = useToast();
  const [tab, setTab] = useState<"components" | "forms">("components");
  const [busy, setBusy] = useState(false);

  // Component form state
  const [showCreateComp, setShowCreateComp] = useState(false);
  const [compName, setCompName] = useState("");
  const [compDesc, setCompDesc] = useState("");
  const [compLeadId, setCompLeadId] = useState("");

  // Intake form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [formTitle, setFormTitle] = useState("");
  const [formDesc, setFormDesc] = useState("");
  const [formType, setFormType] = useState("Task");
  const [formPriority, setFormPriority] = useState("Medium");
  const [formPublic, setFormPublic] = useState(true);

  const hasComponentsApi = Boolean(api.components?.list);
  const hasFormsApi = Boolean(api.forms?.list);

  const componentsQuery = useQuery({
    queryKey: ["project-components", projectId],
    queryFn: () => api.components.list(projectId),
    enabled: Boolean(projectId && hasComponentsApi),
  });

  const formsQuery = useQuery({
    queryKey: ["project-forms", projectId],
    queryFn: () => api.forms.list(projectId),
    enabled: Boolean(projectId && hasFormsApi),
  });

  const membersQuery = useQuery({
    queryKey: ["workspace-members", workspaceId],
    queryFn: () => api.workspaces.members(workspaceId!),
    enabled: Boolean(workspaceId && showCreateComp && api.workspaces?.members),
  });

  if (!hasComponentsApi && !hasFormsApi) return null;

  const components = componentsQuery.data ?? [];
  const forms = formsQuery.data ?? [];

  async function handleCreateComponent(e: React.FormEvent) {
    e.preventDefault();
    if (!compName.trim() || busy) return;
    setBusy(true);
    try {
      await api.components.create(projectId, {
        name: compName.trim(),
        description: compDesc.trim() || undefined,
        lead_user_id: compLeadId || null,
      });
      setCompName("");
      setCompDesc("");
      setCompLeadId("");
      setShowCreateComp(false);
      await client.invalidateQueries({ queryKey: ["project-components", projectId] });
      toast("Component created", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create component", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteComponent(comp: ProjectComponent) {
    setBusy(true);
    try {
      await api.components.delete(projectId, comp.id);
      await client.invalidateQueries({ queryKey: ["project-components", projectId] });
      toast(`Deleted component ${comp.name}`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not delete component", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateForm(e: React.FormEvent) {
    e.preventDefault();
    if (!formTitle.trim() || busy) return;
    setBusy(true);
    try {
      await api.forms.create(projectId, {
        title: formTitle.trim(),
        description: formDesc.trim() || undefined,
        default_type: formType,
        default_priority: formPriority,
        is_public: formPublic,
        enabled: true,
      });
      setFormTitle("");
      setFormDesc("");
      setFormType("Task");
      setFormPriority("Medium");
      setFormPublic(true);
      setShowCreateForm(false);
      await client.invalidateQueries({ queryKey: ["project-forms", projectId] });
      toast("Intake form created", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create intake form", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleFormEnabled(form: IntakeForm) {
    setBusy(true);
    try {
      await api.forms.update(projectId, form.id, { enabled: !form.enabled });
      await client.invalidateQueries({ queryKey: ["project-forms", projectId] });
      toast(form.enabled ? "Intake form paused" : "Intake form enabled", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update intake form", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteForm(form: IntakeForm) {
    setBusy(true);
    try {
      await api.forms.delete(projectId, form.id);
      await client.invalidateQueries({ queryKey: ["project-forms", projectId] });
      toast(`Deleted intake form ${form.title}`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not delete intake form", "error");
    } finally {
      setBusy(false);
    }
  }

  async function copyFormLink(slug: string) {
    const url = `${window.location.origin}/forms/${slug}`;
    if (await copyTextToClipboard(url)) {
      toast("Intake form link copied", "success");
    } else {
      toast("Could not copy form link", "error");
    }
  }

  return (
    <section
      className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
      aria-labelledby="dashboard-components-forms"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/75 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="dashboard-components-forms" className="text-base font-semibold tracking-tight text-foreground">
            Components &amp; Intake Forms
          </h2>
          <div
            role="tablist"
            aria-label="Components and Intake Forms"
            className="inline-flex rounded-lg border border-border bg-secondary/40 p-0.5 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "components"}
              onClick={() => setTab("components")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors",
                tab === "components"
                  ? "bg-card text-primary shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Boxes className="h-3.5 w-3.5" aria-hidden="true" />
              Components ({components.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "forms"}
              onClick={() => setTab("forms")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors",
                tab === "forms"
                  ? "bg-card text-primary shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
              Intake Forms ({forms.length})
            </button>
          </div>
        </div>

        {tab === "components" ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setShowCreateComp((v) => !v)}
            className="gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {showCreateComp ? "Cancel" : "New component"}
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setShowCreateForm((v) => !v)}
            className="gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {showCreateForm ? "Cancel" : "New form"}
          </Button>
        )}
      </div>

      {tab === "components" ? (
        <div>
          {showCreateComp && (
            <form
              onSubmit={(e) => void handleCreateComponent(e)}
              className="space-y-3 border-b border-border/75 bg-secondary/20 px-4 py-4 sm:px-5"
            >
              <div className="grid gap-3 sm:grid-cols-3">
                <Input
                  label="Component name"
                  placeholder="e.g. Auth API"
                  value={compName}
                  onChange={(e) => setCompName(e.target.value)}
                  required
                  maxLength={80}
                />
                <Input
                  label="Description (optional)"
                  placeholder="Subsystem responsibilities"
                  value={compDesc}
                  onChange={(e) => setCompDesc(e.target.value)}
                  maxLength={240}
                />
                <label className="block space-y-1.5 text-xs font-semibold text-foreground">
                  <span>Component lead (optional)</span>
                  <SelectBox
                    fullWidth
                    aria-label="Component lead"
                    value={compLeadId}
                    onChange={(e) => setCompLeadId(e.target.value)}
                  >
                    <option value="">No lead</option>
                    {membersQuery.data?.map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.name}
                      </option>
                    ))}
                  </SelectBox>
                </label>
              </div>
              <div className="flex justify-end">
                <Button type="submit" size="sm" isLoading={busy} disabled={!compName.trim()}>
                  Create component
                </Button>
              </div>
            </form>
          )}

          {componentsQuery.isPending && (
            <ProjectSpinner size="sm" message="Loading components…" className="p-4" />
          )}
          {componentsQuery.isError && (
            <p role="alert" className="px-4 py-6 text-sm text-muted-foreground sm:px-5">
              Could not load components.{" "}
              <button type="button" className="text-primary underline" onClick={() => void componentsQuery.refetch()}>
                Retry
              </button>
            </p>
          )}
          {componentsQuery.isSuccess && components.length === 0 && !showCreateComp && (
            <div className="px-4 py-8 text-center text-sm text-muted-foreground sm:px-5">
              No components yet. Organize issues by subsystem, module, or team ownership.
            </div>
          )}
          {components.length > 0 && (
            <ul className="divide-y divide-border/75">
              {components.map((comp) => (
                <li
                  key={comp.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-accent/35 sm:px-5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">{comp.name}</span>
                      {comp.lead_name && (
                        <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                          Lead: {comp.lead_name}
                        </span>
                      )}
                      {typeof comp.issue_count === "number" && (
                        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary tabular-nums">
                          {comp.issue_count} {comp.issue_count === 1 ? "issue" : "issues"}
                        </span>
                      )}
                    </div>
                    {comp.description && (
                      <p className="mt-0.5 text-xs text-muted-foreground">{comp.description}</p>
                    )}
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    aria-label={`Delete component ${comp.name}`}
                    disabled={busy}
                    onClick={() => void handleDeleteComponent(comp)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div>
          {showCreateForm && (
            <form
              onSubmit={(e) => void handleCreateForm(e)}
              className="space-y-3 border-b border-border/75 bg-secondary/20 px-4 py-4 sm:px-5"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Form title"
                  placeholder="e.g. Bug Report Intake"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  required
                  maxLength={120}
                />
                <Input
                  label="Description (optional)"
                  placeholder="Instructions shown to submitters"
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  maxLength={240}
                />
                <label className="block space-y-1.5 text-xs font-semibold text-foreground">
                  <span>Default issue type</span>
                  <SelectBox
                    fullWidth
                    aria-label="Default issue type"
                    value={formType}
                    onChange={(e) => setFormType(e.target.value)}
                  >
                    {["Task", "Bug", "Story", "Epic"].map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </SelectBox>
                </label>
                <label className="block space-y-1.5 text-xs font-semibold text-foreground">
                  <span>Default priority</span>
                  <SelectBox
                    fullWidth
                    aria-label="Default priority"
                    value={formPriority}
                    onChange={(e) => setFormPriority(e.target.value)}
                  >
                    {["Lowest", "Low", "Medium", "High", "Urgent"].map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </SelectBox>
                </label>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
                  <input
                    type="checkbox"
                    checked={formPublic}
                    onChange={(e) => setFormPublic(e.target.checked)}
                    className="accent-primary"
                  />
                  Allow public submissions via shareable link
                </label>
                <Button type="submit" size="sm" isLoading={busy} disabled={!formTitle.trim()}>
                  Create form
                </Button>
              </div>
            </form>
          )}

          {formsQuery.isPending && (
            <ProjectSpinner size="sm" message="Loading intake forms…" className="p-4" />
          )}
          {formsQuery.isError && (
            <p role="alert" className="px-4 py-6 text-sm text-muted-foreground sm:px-5">
              Could not load intake forms.{" "}
              <button type="button" className="text-primary underline" onClick={() => void formsQuery.refetch()}>
                Retry
              </button>
            </p>
          )}
          {formsQuery.isSuccess && forms.length === 0 && !showCreateForm && (
            <div className="px-4 py-8 text-center text-sm text-muted-foreground sm:px-5">
              No intake forms yet. Create a shareable form so stakeholders or customers can submit issues directly.
            </div>
          )}
          {forms.length > 0 && (
            <ul className="divide-y divide-border/75">
              {forms.map((form) => (
                <li
                  key={form.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-accent/35 sm:px-5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">{form.title}</span>
                      <span
                        className={
                          form.enabled
                            ? "rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400"
                            : "rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
                        }
                      >
                        {form.enabled ? "Active" : "Paused"}
                      </span>
                      <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                        /forms/{form.slug}
                      </span>
                    </div>
                    {form.description && (
                      <p className="mt-0.5 text-xs text-muted-foreground">{form.description}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void copyFormLink(form.slug)}
                      className="gap-1"
                    >
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      Copy link
                    </Button>
                    <a
                      href={`/forms/${form.slug}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-7 items-center gap-1 rounded-[var(--button-radius)] border border-border bg-card px-2 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                    >
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      Open
                    </a>
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => void handleToggleFormEnabled(form)}
                    >
                      {form.enabled ? "Pause" : "Enable"}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      aria-label={`Delete intake form ${form.title}`}
                      disabled={busy}
                      onClick={() => void handleDeleteForm(form)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
