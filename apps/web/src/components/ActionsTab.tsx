import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AutomaticCi } from "./AutomaticCi";
import { request } from "../lib/api/client";
import { Copy, KeyRound, Play, Plus, Server, Sparkles, Square, Trash2 } from "lucide-react";
import { useState } from "react";
import { type AiFailureTriage, type GitRepository, actionsApi } from "../lib/api/git";
import { cn, copyTextToClipboard } from "../lib/utils";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { ProjectSpinner } from "./ui/ProjectSpinner";
import { useToast } from "./ui/Toast";

export function ActionsTab({
  initialRun,
  repo,
  workspaceId,
  canEdit,
  canManage,
}: {
  repo: GitRepository;
  initialRun?: string | null;
  workspaceId: string;
  canEdit: boolean;
  canManage: boolean;
}) {
  const client = useQueryClient();
  const { toast } = useToast();

  const [subTab, setSubTab] = useState<"runs" | "runners" | "secrets">("runs");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(initialRun ?? null);
  const retry = useMutation({
    mutationFn: (id: string) => request<string>(`/repositories/${repo.id}/runs/${id}/retry`, { method: "POST" }),
    onSuccess: (id) => {
      setSelectedRunId(id);
      setTriage(null);
      void client.invalidateQueries({ queryKey: ["repo-ci-runs", repo.id] });
    },
  });
  const [triage, setTriage] = useState<AiFailureTriage | null>(null);
  const [triaging, setTriaging] = useState(false);

  // Dispatch form
  const [wfName, setWfName] = useState("CI Pipeline");
  const [wfRef, setWfRef] = useState(repo.default_branch);
  const [dispatching, setDispatching] = useState(false);

  // Runner form
  const [runnerName, setRunnerName] = useState("");
  const [runnerLabels, setRunnerLabels] = useState("linux,docker");
  const [newRunnerToken, setNewRunnerToken] = useState<string | null>(null);
  const [creatingRunner, setCreatingRunner] = useState(false);

  // Secret form
  const [secretName, setSecretName] = useState("");
  const [secretValue, setSecretValue] = useState("");
  const [savingSecret, setSavingSecret] = useState(false);

  const runsQuery = useQuery({
    queryKey: ["repo-ci-runs", repo.id],
    enabled: subTab === "runs",
    queryFn: () => actionsApi.listRuns(repo.id),
  });

  const runDetailQuery = useQuery({
    queryKey: ["repo-ci-run-detail", repo.id, selectedRunId],
    enabled: subTab === "runs" && Boolean(selectedRunId),
    queryFn: () => actionsApi.getRunDetail(repo.id, selectedRunId!),
  });

  const runnersQuery = useQuery({
    queryKey: ["workspace-ci-runners", workspaceId],
    enabled: subTab === "runners",
    queryFn: () => actionsApi.listRunners(workspaceId),
  });

  const secretsQuery = useQuery({
    queryKey: ["repo-ci-secrets", repo.id],
    enabled: subTab === "secrets",
    queryFn: () => actionsApi.listSecrets(repo.id),
  });

  async function handleDispatch(e: React.FormEvent) {
    e.preventDefault();
    if (dispatching) return;
    setDispatching(true);
    try {
      const created = await actionsApi.dispatchRun(repo.id, {
        workflow_name: wfName.trim() || "CI Pipeline",
        git_ref: wfRef.trim() || repo.default_branch,
      });
      await client.invalidateQueries({ queryKey: ["repo-ci-runs", repo.id] });
      setSelectedRunId(created.run.id);
      toast(`Workflow run #${created.run.run_number} queued`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not dispatch workflow", "error");
    } finally {
      setDispatching(false);
    }
  }

  async function handleCancel(runId: string) {
    try {
      await actionsApi.cancelRun(repo.id, runId);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["repo-ci-runs", repo.id] }),
        client.invalidateQueries({ queryKey: ["repo-ci-run-detail", repo.id, runId] }),
      ]);
      toast("Workflow run cancelled", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not cancel run", "error");
    }
  }

  async function handleTriage(runId: string) {
    setTriaging(true);
    try {
      const res = await actionsApi.aiTriageRun(repo.id, runId);
      setTriage(res);
    } catch (err) {
      toast(err instanceof Error ? err.message : "AI triage failed", "error");
    } finally {
      setTriaging(false);
    }
  }

  async function handleCreateRunner(e: React.FormEvent) {
    e.preventDefault();
    if (!runnerName.trim() || creatingRunner) return;
    setCreatingRunner(true);
    try {
      const labels = runnerLabels
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await actionsApi.createRunner(workspaceId, {
        name: runnerName.trim(),
        labels,
      });
      setNewRunnerToken(res.token);
      setRunnerName("");
      await client.invalidateQueries({ queryKey: ["workspace-ci-runners", workspaceId] });
      toast("CI Runner registered", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not register runner", "error");
    } finally {
      setCreatingRunner(false);
    }
  }

  async function handleDeleteRunner(runnerId: string) {
    try {
      await actionsApi.deleteRunner(workspaceId, runnerId);
      await client.invalidateQueries({ queryKey: ["workspace-ci-runners", workspaceId] });
      toast("Runner removed", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not remove runner", "error");
    }
  }

  async function handleSaveSecret(e: React.FormEvent) {
    e.preventDefault();
    if (!secretName.trim() || !secretValue.trim() || savingSecret) return;
    setSavingSecret(true);
    try {
      await actionsApi.upsertSecret(repo.id, {
        name: secretName.trim(),
        value: secretValue,
      });
      setSecretName("");
      setSecretValue("");
      await client.invalidateQueries({ queryKey: ["repo-ci-secrets", repo.id] });
      toast("CI secret saved", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save secret", "error");
    } finally {
      setSavingSecret(false);
    }
  }

  async function handleDeleteSecret(secretId: string) {
    try {
      await actionsApi.deleteSecret(repo.id, secretId);
      await client.invalidateQueries({ queryKey: ["repo-ci-secrets", repo.id] });
      toast("CI secret deleted", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not delete secret", "error");
    }
  }

  return (
    <div className="space-y-4">
      <fieldset
        aria-label="Actions views"
        className="m-0 inline-flex gap-1 rounded-lg border border-border bg-secondary/40 p-0.5"
      >
        {(
          [
            { id: "runs", label: "Workflow runs", icon: Play },
            { id: "runners", label: "Self-hosted runners", icon: Server },
            { id: "secrets", label: "Secrets", icon: KeyRound },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={subTab === id}
            onClick={() => setSubTab(id)}
            className="inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium text-muted-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm"
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </fieldset>

      {subTab === "runs" && (
        <div className="space-y-4">
          {canManage && <AutomaticCi key={repo.id} repoId={repo.id} />}
          {retry.error && <p role="alert">{retry.error.message}</p>}
          {canEdit && (
            <form
              onSubmit={(e) => void handleDispatch(e)}
              className="flex flex-wrap items-end gap-3 rounded-xl border border-border/75 bg-card p-4"
            >
              <div className="min-w-[180px] flex-1">
                <Input label="Workflow name" value={wfName} onChange={(e) => setWfName(e.target.value)} required />
              </div>
              <div className="min-w-[140px]">
                <Input label="Branch / tag" value={wfRef} onChange={(e) => setWfRef(e.target.value)} required />
              </div>
              <Button type="submit" size="sm" isLoading={dispatching} className="gap-1.5">
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                Run workflow
              </Button>
            </form>
          )}

          {runsQuery.isLoading ? (
            <ProjectSpinner size="sm" message="Loading workflow runs…" />
          ) : (runsQuery.data?.length ?? 0) === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
              No workflow runs yet. Trigger a manual dispatch above or register a self-hosted runner.
            </div>
          ) : (
            <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/75 bg-card">
              {(runsQuery.data ?? []).map((run) => (
                <li
                  key={run.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-secondary/30"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRunId(run.id === selectedRunId ? null : run.id);
                      setTriage(null);
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="text-sm font-semibold text-foreground">
                      {run.workflow_name}{" "}
                      <span className="font-mono text-xs text-muted-foreground">#{run.run_number}</span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      <code>{run.git_ref}</code> · {run.event} · {new Date(run.created_at).toLocaleString()}
                    </p>
                  </button>
                  <div className="flex items-center gap-2">
                    {canManage &&
                      run.workflow_name === "ci/automatic" &&
                      run.event !== "workflow_dispatch" &&
                      (run.status === "failure" || run.status === "cancelled") && (
                        <Button disabled={retry.isPending} onClick={() => retry.mutate(run.id)}>
                          Retry
                        </Button>
                      )}
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize",
                        run.status === "success"
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : run.status === "failure"
                            ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                            : run.status === "in_progress"
                              ? "bg-sky-500/15 text-sky-700 dark:text-sky-300"
                              : "bg-secondary text-muted-foreground",
                      )}
                    >
                      {run.status.replace("_", " ")}
                    </span>
                    {canEdit && (run.status === "queued" || run.status === "in_progress") && (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => void handleCancel(run.id)}
                        className="gap-1"
                      >
                        <Square className="h-3 w-3" aria-hidden="true" />
                        Cancel
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {selectedRunId && runDetailQuery.data && (
            <div className="rounded-xl border border-border/75 bg-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Run #{runDetailQuery.data.run.run_number} jobs</h3>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  isLoading={triaging}
                  onClick={() => void handleTriage(selectedRunId)}
                  className="gap-1"
                >
                  <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  Explain failure with AI Bot
                </Button>
              </div>
              {triage && triage.run_id === selectedRunId && (
                <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs space-y-1.5">
                  <p className="font-semibold text-primary">{triage.summary}</p>
                  <ul className="list-disc pl-4 space-y-1 text-foreground">
                    {triage.suggestions.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}
              {runDetailQuery.data.jobs.map((job) => (
                <div key={job.id} className="rounded-lg border border-border/70 p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-foreground">{job.name}</span>
                    <span className="font-mono text-muted-foreground">{job.status}</span>
                  </div>
                  <pre className="max-h-60 overflow-auto rounded bg-secondary/40 p-2.5 font-mono text-[11px] text-foreground">
                    {job.logs || "Waiting for a self-hosted runner to pick up this job…"}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === "runners" && (
        <div className="space-y-4">
          {canManage && (
            <form
              onSubmit={(e) => void handleCreateRunner(e)}
              className="flex flex-wrap items-end gap-3 rounded-xl border border-border/75 bg-card p-4"
            >
              <div className="min-w-[180px] flex-1">
                <Input
                  label="Runner name"
                  placeholder="build-node-01"
                  value={runnerName}
                  onChange={(e) => setRunnerName(e.target.value)}
                  required
                />
              </div>
              <div className="min-w-[180px]">
                <Input
                  label="Labels (comma-separated)"
                  value={runnerLabels}
                  onChange={(e) => setRunnerLabels(e.target.value)}
                />
              </div>
              <Button type="submit" size="sm" isLoading={creatingRunner} className="gap-1.5">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Register runner
              </Button>
            </form>
          )}

          {newRunnerToken && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-2 text-xs">
              <p className="font-semibold text-emerald-800 dark:text-emerald-200">
                Save this runner token now — it will not be shown again:
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="break-all rounded bg-card px-2 py-1 font-mono text-foreground">{newRunnerToken}</code>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={async () => {
                    if (await copyTextToClipboard(newRunnerToken)) {
                      toast("Runner token copied", "success");
                    }
                  }}
                  className="gap-1"
                >
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  Copy
                </Button>
              </div>
            </div>
          )}

          {runnersQuery.isLoading ? (
            <ProjectSpinner size="sm" message="Loading runners…" />
          ) : (runnersQuery.data?.length ?? 0) === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
              No self-hosted runners registered for this workspace yet.
            </div>
          ) : (
            <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/75 bg-card">
              {(runnersQuery.data ?? []).map((runner) => (
                <li key={runner.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">{runner.name}</span>
                      <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                        {runner.token_prefix}…
                      </span>
                      <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium capitalize text-muted-foreground">
                        {runner.status}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {runner.labels.map((lbl) => (
                        <span
                          key={lbl}
                          className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                        >
                          {lbl}
                        </span>
                      ))}
                    </div>
                  </div>
                  {canManage && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => void handleDeleteRunner(runner.id)}
                      className="gap-1 text-destructive hover:bg-destructive/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Delete
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {subTab === "secrets" && (
        <div className="space-y-4">
          {canManage && (
            <form
              onSubmit={(e) => void handleSaveSecret(e)}
              className="grid gap-3 rounded-xl border border-border/75 bg-card p-4 sm:grid-cols-3"
            >
              <Input
                label="Secret name"
                placeholder="DEPLOY_TOKEN"
                value={secretName}
                onChange={(e) => setSecretName(e.target.value)}
                required
              />
              <Input
                label="Secret value"
                type="password"
                placeholder="••••••••"
                value={secretValue}
                onChange={(e) => setSecretValue(e.target.value)}
                required
              />
              <div className="flex items-end">
                <Button type="submit" size="sm" isLoading={savingSecret} fullWidth>
                  Save secret
                </Button>
              </div>
            </form>
          )}

          {secretsQuery.isLoading ? (
            <ProjectSpinner size="sm" message="Loading secrets…" />
          ) : (secretsQuery.data?.length ?? 0) === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
              No repository CI secrets configured yet.
            </div>
          ) : (
            <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/75 bg-card">
              {(secretsQuery.data ?? []).map((sec) => (
                <li key={sec.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                  <div>
                    <code className="font-mono font-semibold text-foreground">{sec.name}</code>
                    <p className="text-xs text-muted-foreground">
                      Updated {new Date(sec.updated_at).toLocaleDateString()}
                    </p>
                  </div>
                  {canManage && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => void handleDeleteSecret(sec.id)}
                      className="gap-1 text-destructive hover:bg-destructive/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Delete
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
