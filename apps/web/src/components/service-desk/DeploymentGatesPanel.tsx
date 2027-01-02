import { useCallback, useEffect, useState } from "react";
import { RefreshCw, Shield, ShieldAlert, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { Button } from "../ui/Button";
import { DateField } from "../ui/DateField";
import { SelectBox } from "../ui/SelectBox";
import { useToast } from "../ui/Toast";
import {
  type DeploymentEnvironment,
  type DeploymentGateDecision,
  type ProjectDeploymentJob,
  type QueueIssueItem,
  serviceDeskApi,
} from "../../lib/serviceDeskApi";
import { cn, formatRelativeTime } from "../../lib/utils";

interface DeploymentGatesPanelProps {
  projectId: string;
  onChanged: () => Promise<void> | void;
}

export function DeploymentGatesPanel({ projectId, onChanged }: DeploymentGatesPanelProps) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [environments, setEnvironments] = useState<DeploymentEnvironment[]>([]);
  const [jobs, setJobs] = useState<ProjectDeploymentJob[]>([]);
  const [decisions, setDecisions] = useState<DeploymentGateDecision[]>([]);
  const [issues, setIssues] = useState<QueueIssueItem[]>([]);

  // Protected environment form
  const [envName, setEnvName] = useState("");
  const [envProtected, setEnvProtected] = useState(true);
  const [envReqChange, setEnvReqChange] = useState(true);
  const [envReqApproval, setEnvReqApproval] = useState(true);
  const [envReqChecks, setEnvReqChecks] = useState(true);
  const [envEnforceFreezes, setEnvEnforceFreezes] = useState(true);
  const [envChecksCsv, setEnvChecksCsv] = useState("");

  // Change request form
  const [crIssueId, setCrIssueId] = useState("");
  const [crType, setCrType] = useState("normal");
  const [crRisk, setCrRisk] = useState("medium");
  const [crImpact, setCrImpact] = useState("low");
  const [crEnv, setCrEnv] = useState("production");
  const [crCommitSha, setCrCommitSha] = useState("");
  const [crStart, setCrStart] = useState("");
  const [crEnd, setCrEnd] = useState("");

  // Approval nomination form
  const [appIssueId, setAppIssueId] = useState("");
  const [appTitle, setAppTitle] = useState("");
  const [appEmails, setAppEmails] = useState("");
  const [appRequired, setAppRequired] = useState(1);
  const [appCommitSha, setAppCommitSha] = useState("");
  const [appExpiresAt, setAppExpiresAt] = useState("");

  const [busyJobId, setBusyJobId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [envs, dJobs, dDecisions, qIssues] = await Promise.all([
        serviceDeskApi.changes.listEnvironments(projectId),
        serviceDeskApi.changes.listDeploymentJobs(projectId),
        serviceDeskApi.changes.listDeploymentDecisions(projectId),
        serviceDeskApi.queues.listIssues(projectId, { preset: "all" }),
      ]);
      setEnvironments(envs);
      setJobs(dJobs);
      setDecisions(dDecisions);
      setIssues(qIssues);
      if (!crIssueId && qIssues[0]) setCrIssueId(qIssues[0].id);
      if (!appIssueId && qIssues[0]) setAppIssueId(qIssues[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load deployment gate controls");
    } finally {
      setLoading(false);
    }
  }, [projectId, crIssueId, appIssueId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateEnvironment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!envName.trim()) return;
    try {
      await serviceDeskApi.changes.upsertEnvironment(projectId, {
        name: envName.trim(),
        is_protected: envProtected,
        require_change_request: envReqChange,
        require_approval: envReqApproval,
        require_checks: envReqChecks,
        enforce_freezes: envEnforceFreezes,
        required_check_contexts: envChecksCsv
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setEnvName("");
      setEnvChecksCsv("");
      toast("Protected environment saved", "success");
      await loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save environment", "error");
    }
  };

  const handleSaveChangeRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!crIssueId) return;
    try {
      await serviceDeskApi.changes.upsert(projectId, crIssueId, {
        change_type: crType,
        risk_level: crRisk,
        impact: crImpact,
        target_environment: crEnv.trim() || null,
        commit_sha: crCommitSha.trim() || null,
        planned_start: crStart ? new Date(crStart).toISOString() : null,
        planned_end: crEnd ? new Date(crEnd).toISOString() : null,
      });
      setCrCommitSha("");
      toast("Change request linked to issue", "success");
      await Promise.all([loadData(), Promise.resolve(onChanged())]);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save change request", "error");
    }
  };

  const handleNominateApprovers = async (e: React.FormEvent) => {
    e.preventDefault();
    const emails = appEmails
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.includes("@"));
    if (!appIssueId || !appTitle.trim() || emails.length === 0) {
      toast("Select an issue, enter an approval title, and provide at least one approver email", "error");
      return;
    }
    try {
      await serviceDeskApi.approvals.create(projectId, appIssueId, {
        title: appTitle.trim(),
        required_approvals: Math.max(1, Math.min(appRequired, emails.length)),
        approver_emails: emails,
        reviewed_commit_sha: appCommitSha.trim() || undefined,
        expires_at: appExpiresAt ? new Date(appExpiresAt).toISOString() : null,
      });
      setAppTitle("");
      setAppEmails("");
      setAppCommitSha("");
      setAppExpiresAt("");
      toast("Approval gate created and approvers nominated", "success");
      await Promise.all([loadData(), Promise.resolve(onChanged())]);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create approval gate", "error");
    }
  };

  const handleReevaluate = async (job: ProjectDeploymentJob) => {
    setBusyJobId(job.job_id);
    try {
      await serviceDeskApi.changes.reevaluateRun(job.repository_id, job.run_id);
      toast("Deployment gate re-evaluated", "success");
      await loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Re-evaluation failed", "error");
    } finally {
      setBusyJobId(null);
    }
  };

  const handleCancelRun = async (job: ProjectDeploymentJob) => {
    setBusyJobId(job.job_id);
    try {
      await serviceDeskApi.changes.cancelRun(job.repository_id, job.run_id);
      toast("Deployment run cancelled", "info");
      await loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Cancel failed", "error");
    } finally {
      setBusyJobId(null);
    }
  };

  if (loading && environments.length === 0 && jobs.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-4 text-xs text-muted-foreground">
        Loading deployment gates and protected environments…
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="flex items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive">
        <span>{error}</span>
        <Button type="button" size="sm" variant="outline" onClick={() => void loadData()}>
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Protected Environments Configuration */}
        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              <Shield className="h-4 w-4 text-primary" aria-hidden="true" />
              Protected Environments ({environments.length})
            </h2>
          </div>
          <form onSubmit={(e) => void handleCreateEnvironment(e)} className="space-y-2">
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="text"
                required
                aria-label="Environment name"
                value={envName}
                onChange={(e) => setEnvName(e.target.value)}
                placeholder="e.g. Production, Staging"
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                aria-label="Required check contexts"
                value={envChecksCsv}
                onChange={(e) => setEnvChecksCsv(e.target.value)}
                placeholder="Required checks (ci/test, qa/requirements)"
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
              />
            </div>
            <p className="text-xs text-muted-foreground">Add qa/requirements to require passing results for every test case on the linked change. Use the exact commit SHA as the build ID.</p>
            <div className="grid grid-cols-2 gap-1.5 text-xs text-foreground">
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={envProtected} onChange={(e) => setEnvProtected(e.target.checked)} />
                Protected
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={envReqChange} onChange={(e) => setEnvReqChange(e.target.checked)} />
                Require Change
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={envReqApproval} onChange={(e) => setEnvReqApproval(e.target.checked)} />
                Require Approval
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={envReqChecks} onChange={(e) => setEnvReqChecks(e.target.checked)} />
                Require CI Checks
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={envEnforceFreezes} onChange={(e) => setEnvEnforceFreezes(e.target.checked)} />
                Enforce Freezes
              </label>
            </div>
            <div className="flex justify-end">
              <Button type="submit" size="sm">Save Environment</Button>
            </div>
          </form>

          {environments.length === 0 ? (
            <p className="text-xs text-muted-foreground">No environments configured yet. Add Production to enforce runner pickup gates.</p>
          ) : (
            <div className="divide-y divide-border">
              {environments.map((env) => (
                <div key={env.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-foreground">{env.name}</span>
                      <code className="rounded bg-secondary px-1.5 py-0.5 text-[10px]">{env.slug}</code>
                      {env.is_protected && (
                        <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                          Protected
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      {[
                        env.require_change_request && "Change Req",
                        env.require_approval && "CAB Approval",
                        env.require_checks && (env.required_check_contexts.length > 0 ? `Checks: ${env.required_check_contexts.join(", ")}` : "Passing CI"),
                        env.enforce_freezes && "Freeze Guard",
                      ]
                        .filter(Boolean)
                        .join(" · ") || "No restrictions"}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete environment ${env.name}`}
                    onClick={() => void serviceDeskApi.changes.deleteEnvironment(projectId, env.id).then(loadData)}
                    className="p-1 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Link Change Request & Nominate Approvers */}
        <section className="space-y-4 rounded-xl border border-border bg-card p-4">
          <form onSubmit={(e) => void handleSaveChangeRequest(e)} className="space-y-2">
            <h2 className="text-sm font-semibold">Create / Link Change Request</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              <SelectBox fullWidth size="sm" aria-label="Change issue" value={crIssueId} onChange={(e) => setCrIssueId(e.target.value)}>
                <option value="">Select issue…</option>
                {issues.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.identifier} · {item.title}
                  </option>
                ))}
              </SelectBox>
              <SelectBox fullWidth size="sm" aria-label="Change type" value={crType} onChange={(e) => setCrType(e.target.value)}>
                <option value="normal">Normal Change (CAB required)</option>
                <option value="standard">Standard Change (Pre-approved)</option>
                <option value="emergency">Emergency Change (Freeze bypass)</option>
              </SelectBox>
              <SelectBox fullWidth size="sm" aria-label="Risk level" value={crRisk} onChange={(e) => setCrRisk(e.target.value)}>
                <option value="low">Low risk</option>
                <option value="medium">Medium risk</option>
                <option value="high">High risk</option>
                <option value="critical">Critical risk</option>
              </SelectBox>
              <SelectBox fullWidth size="sm" aria-label="Impact level" value={crImpact} onChange={(e) => setCrImpact(e.target.value)}>
                <option value="low">Low impact</option>
                <option value="medium">Medium impact</option>
                <option value="high">High impact</option>
              </SelectBox>
              <input
                type="text"
                aria-label="Target environment"
                value={crEnv}
                onChange={(e) => setCrEnv(e.target.value)}
                placeholder="Target env (e.g. production)"
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                aria-label="Authorized commit SHA"
                value={crCommitSha}
                onChange={(e) => setCrCommitSha(e.target.value)}
                placeholder="Commit SHA (40-char hex)"
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-xs"
              />
              <DateField label="Planned start" hideLabel size="sm" includeTime placeholder="Planned start (optional)" value={crStart} onChange={setCrStart} />
              <DateField label="Planned end" hideLabel size="sm" includeTime placeholder="Planned end (optional)" min={crStart ? crStart.slice(0, 10) : undefined} value={crEnd} onChange={setCrEnd} />
            </div>
            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={!crIssueId}>Link Change Request</Button>
            </div>
          </form>

          <form onSubmit={(e) => void handleNominateApprovers(e)} className="space-y-2 border-t border-border pt-3">
            <h2 className="text-sm font-semibold">Nominate Approvers (Revision-Bound)</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              <SelectBox fullWidth size="sm" aria-label="Approval issue" value={appIssueId} onChange={(e) => setAppIssueId(e.target.value)}>
                <option value="">Select issue…</option>
                {issues.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.identifier} · {item.title}
                  </option>
                ))}
              </SelectBox>
              <input
                type="text"
                required
                aria-label="Approval gate title"
                value={appTitle}
                onChange={(e) => setAppTitle(e.target.value)}
                placeholder="e.g. Production CAB sign-off"
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                required
                aria-label="Approver emails"
                value={appEmails}
                onChange={(e) => setAppEmails(e.target.value)}
                placeholder="alice@acme.com, bob@acme.com"
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs sm:col-span-2"
              />
              <input
                type="text"
                aria-label="Reviewed commit SHA"
                value={appCommitSha}
                onChange={(e) => setAppCommitSha(e.target.value)}
                placeholder="Commit SHA to bind approval"
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-xs"
              />
              <DateField label="Approval expiry" hideLabel size="sm" includeTime placeholder="Expires at (optional)" value={appExpiresAt} onChange={setAppExpiresAt} />
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                Required votes
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={appRequired}
                  onChange={(e) => setAppRequired(Number(e.target.value) || 1)}
                  className="w-20 rounded-lg border border-border bg-background px-2 py-1 text-xs text-foreground"
                />
              </label>
              <div className="flex justify-end">
                <Button type="submit" size="sm" disabled={!appIssueId}>Create Approval Gate</Button>
              </div>
            </div>
          </form>
        </section>
      </div>

      {/* Live Deployment Jobs & Gate Outcomes */}
      <section className="rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            Enforced Deployment Jobs ({jobs.length})
          </h2>
          <Button type="button" size="sm" variant="outline" onClick={() => void loadData()}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </Button>
        </div>
        {jobs.length === 0 ? (
          <p className="p-6 text-center text-xs text-muted-foreground">
            No deployment jobs queued or executed for this project yet.
          </p>
        ) : (
          <div className="divide-y divide-border">
            {jobs.map((job) => (
              <div key={job.job_id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-xs">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-foreground">{job.workflow_name}</span>
                    <span className="text-muted-foreground">#{job.run_number} · {job.job_name}</span>
                    {job.target_environment && (
                      <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px]">
                        env:{job.target_environment}
                      </span>
                    )}
                    {job.change_identifier && (
                      <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary">
                        {job.change_identifier}
                      </span>
                    )}
                    {job.commit_sha && (
                      <code className="rounded bg-secondary px-1.5 py-0.5 text-[10px]">
                        {job.commit_sha.slice(0, 8)}
                      </code>
                    )}
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase",
                        job.gate_status === "blocked"
                          ? "bg-destructive/15 text-destructive"
                          : job.gate_status === "allowed"
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-secondary text-muted-foreground",
                      )}
                    >
                      gate: {job.gate_status}
                    </span>
                    <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold uppercase">
                      {job.status}
                    </span>
                  </div>
                  {job.blocked_reason && (
                    <div className="flex items-start gap-1.5 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-destructive">
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <div>
                        <div><strong>Blocked:</strong> {job.blocked_reason}</div>
                        {job.blocked_next_action && (
                          <div className="mt-0.5 text-foreground">
                            <strong>Next action:</strong> {job.blocked_next_action}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
                {job.status === "queued" && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      isLoading={busyJobId === job.job_id}
                      onClick={() => void handleReevaluate(job)}
                    >
                      <RefreshCw className="mr-1 h-3 w-3" aria-hidden="true" />
                      Re-evaluate
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busyJobId === job.job_id}
                      onClick={() => void handleCancelRun(job)}
                    >
                      <XCircle className="mr-1 h-3 w-3" aria-hidden="true" />
                      Cancel
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {decisions.length > 0 && (
        <section className="rounded-xl border border-border bg-card">
          <div className="border-b border-border px-4 py-3 text-sm font-semibold">
            Recent Gate Decisions Audit ({decisions.length})
          </div>
          <div className="divide-y divide-border">
            {decisions.slice(0, 15).map((d) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs">
                <div className="min-w-0">
                  <span
                    className={cn(
                      "mr-2 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase",
                      d.decision === "blocked"
                        ? "bg-destructive/15 text-destructive"
                        : d.decision === "claimed" || d.decision === "allowed"
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : "bg-secondary text-muted-foreground",
                    )}
                  >
                    {d.decision}
                  </span>
                  {d.environment_slug && <code className="mr-1.5 rounded bg-secondary px-1 py-0.5 text-[10px]">{d.environment_slug}</code>}
                  {d.commit_sha && <code className="mr-1.5 rounded bg-secondary px-1 py-0.5 text-[10px]">{d.commit_sha.slice(0, 8)}</code>}
                  <span className="text-muted-foreground">
                    {Array.isArray(d.reasons) && d.reasons.length > 0 ? d.reasons.join("; ") : "Policy satisfied"}
                  </span>
                </div>
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {formatRelativeTime(d.created_at)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
