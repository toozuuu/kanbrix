import { useState } from "react";
import { SelectBox } from "../ui/SelectBox";
import { Sprint, Issue } from "../../types";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { Modal } from "../ui/Modal";
import { Avatar } from "../ui/Avatar";
import { api } from "../../lib/api";
import { useToast } from "../ui/Toast";
import { useWorkspace } from "../../context/WorkspaceContext";
import { useConfiguration } from "../../context/useConfiguration";
import { getPriorityColor } from "../../lib/utils";
import { IssueTypeBadge } from "../issues/IssueTypeIcon";
import { Play, CheckCircle2, Layers, Plus } from "lucide-react";
import { LabelBadge } from "../ui/LabelBadge";

interface SprintPlanningProps {
  sprints: Sprint[];
  issues: Issue[];
  onIssueClick: (issue: Issue) => void;
  onRefresh: () => void;
  onOpenNewSprint: () => void;
  onOpenNewIssue: () => void;
}

export function SprintPlanning({
  sprints,
  issues,
  onIssueClick,
  onRefresh,
  onOpenNewSprint,
  onOpenNewIssue,
}: SprintPlanningProps) {
  const { toast } = useToast();
  const { currentWorkspace } = useWorkspace();
  const restrictions = useConfiguration().data?.configuration?.restrictions;
  const role = currentWorkspace?.role;
  const canManageSprints =
    !!role && role !== "Viewer" && (role === "Owner" || !restrictions?.[role]?.includes("manage_sprints"));
  const canEditIssues =
    !!role && role !== "Viewer" && (role === "Owner" || !restrictions?.[role]?.includes("edit_issues"));

  const [completingSprint, setCompletingSprint] = useState<Sprint | null>(null);
  const [rolloverTarget, setRolloverTarget] = useState<"backlog" | "next_sprint" | "new_sprint">("backlog");
  const [targetSprintId, setTargetSprintId] = useState("");
  const [newSprintName, setNewSprintName] = useState("");
  const [completeBusy, setCompleteBusy] = useState(false);

  const handleStartSprint = async (sprintId: string) => {
    try {
      await api.sprints.start(sprintId);
      toast("Sprint started!", "success");
      onRefresh();
    } catch (e: any) {
      toast(e.message || "Failed to start sprint", "error");
    }
  };

  const openCompleteModal = (sprint: Sprint) => {
    const firstPlanned = plannedSprints[0];
    setCompletingSprint(sprint);
    setRolloverTarget(firstPlanned ? "next_sprint" : "backlog");
    setTargetSprintId(firstPlanned?.id ?? "");
    setNewSprintName(`${sprint.name} (Next)`);
  };

  const handleConfirmCompleteSprint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completingSprint || completeBusy) return;
    if (rolloverTarget === "new_sprint" && !newSprintName.trim()) {
      toast("Enter a name for the new sprint", "error");
      return;
    }
    setCompleteBusy(true);
    try {
      await api.sprints.complete(completingSprint.id, {
        move_incomplete_to: rolloverTarget,
        ...(rolloverTarget === "next_sprint" && targetSprintId ? { target_sprint_id: targetSprintId } : {}),
        ...(rolloverTarget === "new_sprint" ? { new_sprint_name: newSprintName.trim() } : {}),
      });
      const destMsg =
        rolloverTarget === "next_sprint"
          ? "unfinished items moved to the selected sprint."
          : rolloverTarget === "new_sprint"
            ? `unfinished items moved to "${newSprintName.trim()}".`
            : "unfinished items moved to backlog.";
      toast(`Sprint completed! ${destMsg}`, "success");
      setCompletingSprint(null);
      onRefresh();
    } catch (err: any) {
      toast(err.message || "Failed to complete sprint", "error");
    } finally {
      setCompleteBusy(false);
    }
  };

  const handleAssignToSprint = async (issueId: string, sprintId: string | null) => {
    try {
      await api.issues.update(issueId, { sprint_id: sprintId });
      toast("Issue updated", "success");
      onRefresh();
    } catch (e: any) {
      toast(e.message || "Failed to assign issue", "error");
    }
  };

  const activeSprint = sprints.find((s) => s.status === "active");
  const plannedSprints = sprints.filter((s) => s.status === "planned");
  const bySprint = new Map<string, Issue[]>();
  for (const issue of issues) {
    const key = issue.sprint_id ?? "";
    const group = bySprint.get(key);
    if (group) group.push(issue);
    else bySprint.set(key, [issue]);
  }
  const backlogIssues = bySprint.get("") ?? [];

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="page-header">
        <div>
          <h1 className="page-heading">Sprint Planning &amp; Backlog</h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Organize upcoming work into iteration cycles and manage your project backlog.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={onOpenNewSprint}
            disabled={!canManageSprints}
            title={!canManageSprints ? "You do not have permission to manage sprints" : undefined}
            className="gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Sprint</span>
          </Button>
          <Button
            size="sm"
            onClick={onOpenNewIssue}
            disabled={!canEditIssues}
            title={!canEditIssues ? "You do not have permission to create issues" : undefined}
            className="gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Issue</span>
          </Button>
        </div>
      </div>

      {/* Active Sprint Section */}
      {activeSprint && (
        <div className="rounded-2xl border border-l-4 border-primary/30 border-l-primary bg-card p-5 space-y-3 shadow-[var(--shadow-sm)]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="flex h-2 w-2 rounded-full bg-emerald-500" />
              <h3 className="text-sm font-bold text-foreground">{activeSprint.name}</h3>
              <span className="text-xs font-semibold bg-primary/15 text-primary px-2 py-0.5 rounded-full uppercase tracking-wider">
                Active Sprint
              </span>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={!canManageSprints}
              title={!canManageSprints ? "You do not have permission to manage sprints" : undefined}
              onClick={() => openCompleteModal(activeSprint)}
              className="gap-1.5 text-xs border-primary/40 hover:bg-primary/10 hover:border-primary/50"
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              <span>Complete Sprint</span>
            </Button>
          </div>

          {activeSprint.goal && (
            <p className="text-xs text-muted-foreground italic">Goal: "{activeSprint.goal}"</p>
          )}

          {/* Active sprint issues */}
          <div className="space-y-1.5 pt-1">
            {(bySprint.get(activeSprint.id) ?? [])
              .map((issue) => (
                <div
                  key={issue.id}
                  onClick={() => onIssueClick(issue)}
                  className="motion-issue-row flex items-center justify-between p-3 rounded-lg border border-border/60 bg-secondary/30 hover:border-primary/40 transition-colors cursor-pointer text-xs"
                >
                  <div className="flex flex-col gap-1 truncate">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-primary">{issue.identifier}</span>
                      <span className="font-medium text-foreground truncate">{issue.title}</span>
                    </div>
                    {!!issue.labels?.length && (
                      <div className="flex items-center gap-1 flex-wrap">
                        {issue.labels.map(label => (
                          <LabelBadge key={label.id} label={label} />
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="px-1.5 py-0.5 rounded text-xs font-semibold bg-muted text-muted-foreground">
                      {issue.status_name}
                    </span>
                    {issue.assignee_name && <Avatar name={issue.assignee_name} src={issue.assignee_avatar_url} size="sm" />}
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Planned Sprints */}
      {plannedSprints.map((sprint) => {
        const sprintIssues = bySprint.get(sprint.id) ?? [];
        const sprintPoints = sprintIssues.reduce((sum, i) => sum + (i.story_points ?? 0), 0);

        return (
          <div key={sprint.id} className="rounded-2xl border border-border/75 bg-card p-5 space-y-3 shadow-[var(--shadow-sm)]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Layers className="h-4 w-4 text-muted-foreground" />
                <h3 className="text-sm font-semibold text-foreground">{sprint.name}</h3>
                <span className="text-xs bg-muted px-2 py-0.5 rounded-full font-semibold text-muted-foreground">
                  {sprintIssues.length} issues
                </span>
                {sprintPoints > 0 && (
                  <span className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full font-semibold tabular-nums">
                    {sprintPoints} pts
                  </span>
                )}
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={!canManageSprints}
                title={!canManageSprints ? "You do not have permission to manage sprints" : undefined}
                onClick={() => handleStartSprint(sprint.id)}
                className="gap-1.5 text-xs"
              >
                <Play className="h-3.5 w-3.5 text-primary" />
                <span>Start Sprint</span>
              </Button>
            </div>

            {sprint.goal && (
              <p className="text-xs text-muted-foreground italic">Goal: "{sprint.goal}"</p>
            )}

            <div className="space-y-1.5 pt-1">
              {sprintIssues.map((issue) => (
                <div
                  key={issue.id}
                  onClick={() => onIssueClick(issue)}
                  className="motion-issue-row flex items-center justify-between p-3 rounded-lg border border-border/60 bg-secondary/30 hover:border-primary/40 transition-colors cursor-pointer text-xs"
                >
                  <div className="flex flex-col gap-1 truncate">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono font-semibold text-primary">{issue.identifier}</span>
                      <span className="font-medium text-foreground truncate">{issue.title}</span>
                    </div>
                    {!!issue.labels?.length && (
                      <div className="flex items-center gap-1 flex-wrap">
                        {issue.labels.map(label => (
                          <LabelBadge key={label.id} label={label} />
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleAssignToSprint(issue.id, null);
                      }}
                      className="text-xs text-muted-foreground hover:text-destructive px-1.5 py-0.5 rounded border border-border hover:bg-accent transition-colors"
                    >
                      Move to Backlog
                    </button>
                    {issue.assignee_name && <Avatar name={issue.assignee_name} src={issue.assignee_avatar_url} size="sm" />}
                  </div>
                </div>
              ))}

              {sprintIssues.length === 0 && (
                <div className="py-4 text-center text-xs text-muted-foreground/60 border border-dashed border-border/50 rounded-lg">
                  No issues in this sprint. Move issues here from the backlog below.
                </div>
              )}
            </div>
          </div>
        );
      })}

      {/* Product Backlog Section */}
      <div className="rounded-2xl border border-border/75 bg-card p-5 space-y-3 shadow-[var(--shadow-sm)]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-foreground">Backlog</h3>
            <span className="text-xs bg-muted px-2 py-0.5 rounded-full font-semibold text-muted-foreground">
              {backlogIssues.length} issues
            </span>
          </div>
        </div>

        <div className="space-y-1.5">
          {backlogIssues.map((issue) => {
            const priorityStyle = getPriorityColor(issue.priority);

            return (
              <div
                key={issue.id}
                onClick={() => onIssueClick(issue)}
                className="motion-issue-row flex items-center justify-between p-3 rounded-lg border border-border/60 bg-secondary/30 hover:border-primary/40 transition-colors cursor-pointer text-xs group"
              >
                <div className="flex flex-col gap-1 truncate">
                  <div className="flex items-center gap-2.5">
                    <IssueTypeBadge type={issue.type} />
                    <span className="font-mono font-semibold text-primary">{issue.identifier}</span>
                    <span className="font-medium text-foreground truncate">{issue.title}</span>
                  </div>
                  {!!issue.labels?.length && (
                    <div className="flex items-center gap-1 flex-wrap opacity-70">
                      {issue.labels.map(label => (
                        <LabelBadge key={label.id} label={label} />
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className={`px-1.5 py-0.5 rounded border text-xs font-medium uppercase ${priorityStyle}`}>
                    {issue.priority}
                  </span>

                  {/* Move to sprint selector */}
                  {sprints.length > 0 && (
                    <SelectBox aria-label={`Move ${issue.title} to sprint`}
                      disabled={!canEditIssues}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        const targetSprintId = e.target.value || null;
                        handleAssignToSprint(issue.id, targetSprintId);
                      }}
                      value=""
                    >
                      <option value="" disabled>
                        Move to Sprint...
                      </option>
                      {sprints.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.status})
                        </option>
                      ))}
                    </SelectBox>
                  )}

                  {issue.assignee_name && <Avatar name={issue.assignee_name} src={issue.assignee_avatar_url} size="sm" />}
                </div>
              </div>
            );
          })}

          {backlogIssues.length === 0 && (
            <div className="py-6 text-center text-xs text-muted-foreground/60 border border-dashed border-border/50 rounded-lg">
              Your backlog is clear! Create an issue to plan your next sprint.
            </div>
          )}
        </div>
      </div>

      {completingSprint && (() => {
        const sprintIssues = bySprint.get(completingSprint.id) ?? [];
        const completedCount = sprintIssues.filter((i) => i.status_category.toLowerCase() === "done").length;
        const incompleteCount = sprintIssues.length - completedCount;

        return (
          <Modal
            isOpen={Boolean(completingSprint)}
            onClose={() => !completeBusy && setCompletingSprint(null)}
            title={`Complete ${completingSprint.name}`}
            description={`${completedCount} completed · ${incompleteCount} unfinished`}
            maxWidth="md"
          >
            <form onSubmit={(e) => void handleConfirmCompleteSprint(e)} className="space-y-4">
              <p className="text-sm text-muted-foreground">
                {incompleteCount > 0
                  ? `Choose where to move ${incompleteCount} unfinished ${incompleteCount === 1 ? "issue" : "issues"}:`
                  : "All issues in this sprint are done! Confirm to close this sprint."}
              </p>

              {incompleteCount > 0 && (
                <fieldset className="space-y-2.5" disabled={completeBusy}>
                  <legend className="sr-only">Move unfinished issues to</legend>

                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border/75 bg-secondary/20 p-3 text-sm hover:border-primary/40">
                    <input
                      type="radio"
                      name="rolloverTarget"
                      value="backlog"
                      checked={rolloverTarget === "backlog"}
                      onChange={() => setRolloverTarget("backlog")}
                      className="mt-0.5 accent-primary"
                    />
                    <span>
                      <span className="block font-medium text-foreground">Backlog</span>
                      <span className="text-xs text-muted-foreground">Return incomplete issues to the project backlog.</span>
                    </span>
                  </label>

                  <label
                    className={`flex items-start gap-2.5 rounded-lg border border-border/75 bg-secondary/20 p-3 text-sm ${
                      plannedSprints.length === 0 ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:border-primary/40"
                    }`}
                  >
                    <input
                      type="radio"
                      name="rolloverTarget"
                      value="next_sprint"
                      disabled={plannedSprints.length === 0}
                      checked={rolloverTarget === "next_sprint"}
                      onChange={() => {
                        setRolloverTarget("next_sprint");
                        if (!targetSprintId && plannedSprints[0]) setTargetSprintId(plannedSprints[0].id);
                      }}
                      className="mt-0.5 accent-primary"
                    />
                    <span className="min-w-0 flex-1 space-y-2">
                      <span className="block font-medium text-foreground">Next planned sprint</span>
                      {plannedSprints.length > 0 ? (
                        <SelectBox
                          fullWidth
                          aria-label="Target planned sprint"
                          value={targetSprintId}
                          disabled={rolloverTarget !== "next_sprint" || completeBusy}
                          onChange={(e) => setTargetSprintId(e.target.value)}
                        >
                          {plannedSprints.map((s) => (
                            <option key={s.id} value={s.id}>{s.name}</option>
                          ))}
                        </SelectBox>
                      ) : (
                        <span className="block text-xs text-muted-foreground">No planned sprints available.</span>
                      )}
                    </span>
                  </label>

                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border/75 bg-secondary/20 p-3 text-sm hover:border-primary/40">
                    <input
                      type="radio"
                      name="rolloverTarget"
                      value="new_sprint"
                      checked={rolloverTarget === "new_sprint"}
                      onChange={() => setRolloverTarget("new_sprint")}
                      className="mt-0.5 accent-primary"
                    />
                    <span className="min-w-0 flex-1 space-y-2">
                      <span className="block font-medium text-foreground">Create new sprint</span>
                      {rolloverTarget === "new_sprint" && (
                        <Input
                          label="New sprint name"
                          value={newSprintName}
                          onChange={(e) => setNewSprintName(e.target.value)}
                          placeholder="e.g. Sprint 14"
                          maxLength={80}
                          required
                        />
                      )}
                    </span>
                  </label>
                </fieldset>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" size="sm" disabled={completeBusy} onClick={() => setCompletingSprint(null)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" isLoading={completeBusy}>
                  Complete sprint
                </Button>
              </div>
            </form>
          </Modal>
        );
      })()}
    </div>
  );
}
