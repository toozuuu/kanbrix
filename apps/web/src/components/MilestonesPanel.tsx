import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Flag, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { milestonesApi, type ProjectMilestone } from "../lib/api/forgeDevHub";
import { Button } from "./ui/Button";
import { DateField } from "./ui/DateField";
import { Input } from "./ui/Input";
import { ProjectSpinner } from "./ui/ProjectSpinner";
import { useToast } from "./ui/Toast";

export function MilestonesPanel({ projectId }: { projectId: string }) {
  const client = useQueryClient();
  const { toast } = useToast();
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [busy, setBusy] = useState(false);

  const milestonesQuery = useQuery({
    queryKey: ["project-milestones", projectId],
    queryFn: () => milestonesApi.list(projectId),
    enabled: Boolean(projectId),
  });

  const milestones = milestonesQuery.data ?? [];

  async function refresh() {
    await client.invalidateQueries({ queryKey: ["project-milestones", projectId] });
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      await milestonesApi.create(projectId, {
        title: title.trim(),
        description: description.trim() || undefined,
        due_date: dueDate ? `${dueDate}T00:00:00Z` : undefined,
      });
      setTitle("");
      setDescription("");
      setDueDate("");
      setShowCreate(false);
      await refresh();
      toast("Milestone created", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create milestone", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleState(m: ProjectMilestone) {
    setBusy(true);
    try {
      const next = m.state === "open" ? "closed" : "open";
      await milestonesApi.update(projectId, m.id, { state: next });
      await refresh();
      toast(next === "closed" ? `Closed ${m.title}` : `Reopened ${m.title}`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update milestone", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(m: ProjectMilestone) {
    setBusy(true);
    try {
      await milestonesApi.delete(projectId, m.id);
      await refresh();
      toast(`Deleted milestone ${m.title}`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not delete milestone", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-t border-border/75">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border/60 px-4 py-4 sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <Flag className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <h3 className="text-base font-semibold tracking-tight text-foreground">Milestones</h3>
          <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
            {milestones.length}
          </span>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setShowCreate((v) => !v)}
          className="gap-1.5"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          {showCreate ? "Cancel" : "New milestone"}
        </Button>
      </div>

      {showCreate && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="grid gap-3 border-b border-border/75 bg-secondary/20 px-4 py-4 sm:grid-cols-3 sm:px-5"
        >
          <Input
            label="Milestone title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Q1 Security Hardening"
            required
          />
          <Input
            label="Description (optional)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Target goals and scope"
          />
          <DateField
            label="Due date (optional)"
            value={dueDate}
            onChange={setDueDate}
          />
          <div className="flex justify-end gap-2 sm:col-span-3">
            <Button type="button" size="sm" variant="ghost" onClick={() => setShowCreate(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" isLoading={busy} disabled={!title.trim()}>
              Create milestone
            </Button>
          </div>
        </form>
      )}

      {milestonesQuery.isPending ? (
        <ProjectSpinner size="sm" message="Loading milestones…" className="px-4 py-4 sm:px-5" />
      ) : milestonesQuery.isError ? (
        <p role="alert" className="px-4 py-6 text-sm text-muted-foreground sm:px-5">
          Could not load milestones.{" "}
          <button
            type="button"
            className="text-primary underline"
            onClick={() => void milestonesQuery.refetch()}
          >
            Retry
          </button>
        </p>
      ) : milestones.length === 0 ? (
        !showCreate && (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center sm:px-5">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
              <Flag className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="text-sm font-medium text-foreground">No milestones yet</p>
            <p className="max-w-sm text-xs text-muted-foreground">
              Track cross-sprint delivery targets with completion progress bars.
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setShowCreate(true)}
              className="mt-1 gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Create first milestone
            </Button>
          </div>
        )
      ) : (
        <ul className="divide-y divide-border/75">
          {milestones.map((m) => {
            const total = m.open_issues + m.closed_issues;
            const pct = total > 0 ? Math.round((m.closed_issues / total) * 100) : 0;
            const isClosed = m.state === "closed";
            return (
              <li
                key={m.id}
                className="space-y-2.5 px-4 py-3.5 transition-colors hover:bg-accent/35 sm:px-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">{m.title}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          isClosed
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-primary/15 text-primary"
                        }`}
                      >
                        {isClosed ? "Closed" : "Open"}
                      </span>
                      {m.due_date && (
                        <span className="text-xs text-muted-foreground">
                          Due {m.due_date.slice(0, 10)}
                        </span>
                      )}
                    </div>
                    {m.description && (
                      <p className="mt-0.5 text-xs text-muted-foreground">{m.description}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void handleToggleState(m)}
                      className="gap-1"
                    >
                      {isClosed ? (
                        <>
                          <RotateCcw className="h-3 w-3" aria-hidden="true" /> Reopen
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Close
                        </>
                      )}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      aria-label={`Delete milestone ${m.title}`}
                      disabled={busy}
                      onClick={() => void handleDelete(m)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <div
                    className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
                    role="progressbar"
                    aria-label={`${m.title} progress`}
                    aria-valuenow={pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {m.closed_issues}/{total} ({pct}%)
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
