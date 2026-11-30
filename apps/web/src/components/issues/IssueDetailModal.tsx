import { ProjectLabelPicker } from "./ProjectLabelPicker";
import { IssueRelationsPanel } from "./IssueRelationsPanel";
import { ConfirmAction } from "../ui/ActionDialogs";
import { SelectBox } from "../ui/SelectBox";
import { DateField } from "../ui/DateField";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../../context/AuthContext";
import {useTranslation} from "react-i18next";
import {Attachments} from "./Attachments";
import {Markdown,MarkdownEditor} from "../MarkdownEditor";
import React, { useState, useEffect } from "react";
import { useIssueForm } from "../../context/useIssueForm";
import { useWorkspace } from "../../context/WorkspaceContext";
import { CustomFields } from "../CustomFields";
import type { Values } from "../../types/configuration";
import { Modal } from "../ui/Modal";
import { Button } from "../ui/Button";
import { Avatar } from "../ui/Avatar";
import { LabelBadge } from "../ui/LabelBadge";
import { Issue, Comment, IssueStatus } from "../../types";
import { api } from "../../lib/api";
import { issuePath } from "../../lib/issueLinks";
import { useToast } from "../ui/Toast";
import { formatDate, formatRelativeTime } from "../../lib/utils";
import { Link2, Trash2, Send, MessageSquare } from "lucide-react";

type IssueDraft = {
  title: string;
  description: string;
  type: string;
  priority: string;
  status_id: string;
  assignee_id: string | null;
  sprint_id: string | null;
  due_date: string | null;
  custom_values: Values;
  labels: string[];
};

function createDraft(issue: Issue): IssueDraft {
  return {
    title: issue.title,
    description: issue.description ?? "",
    type: issue.type,
    priority: issue.priority,
    status_id: issue.status_id,
    assignee_id: issue.assignee_id ?? null,
    sprint_id: issue.sprint_id ?? null,
    due_date: issue.due_date?.slice(0, 10) ?? null,
    custom_values: issue.custom_values ?? {},
    labels: (issue.labels ?? []).map(label => label.id).sort(),
  };
}

interface IssueDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  issue: Issue | null;
  statuses: IssueStatus[];
  onIssueUpdated: (issue: Issue) => void;
  onIssueDeleted: () => void;
}

export function IssueDetailModal({
  isOpen,
  onClose,
  issue,
  statuses,
  onIssueUpdated,
  onIssueDeleted,
}: IssueDetailModalProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const {t}=useTranslation();
  const cfg=useIssueForm();
  const { currentWorkspace } = useWorkspace();
  const { user } = useAuth();
  const projectId = issue?.project_id;
  const workspaceId = currentWorkspace?.id;
  const sprints = useQuery({
    queryKey: ["project-sprints", projectId],
    queryFn: () => api.sprints.list(projectId!),
    enabled: isOpen && !!projectId,
  });
  const members = useQuery({
    queryKey: ["issue-assignees", workspaceId],
    queryFn: () => api.workspaces.members(workspaceId!),
    enabled: isOpen && !!workspaceId,
  });
  const [comments, setComments] = useState<Comment[]>([]);
  const [activityView, setActivityView] = useState<"comments" | "history">("comments");
  const [newComment, setNewComment] = useState("");
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [editor, setEditor] = useState<{ original: IssueDraft; draft: IssueDraft } | null>(null);
  const [saveError, setSaveError] = useState("");
  const { toast } = useToast();
  const draft = editor?.draft;

  function changeDraft(fields: Partial<IssueDraft>) {
    setEditor(current => current && { ...current, draft: { ...current.draft, ...fields } });
  }

  function cancelEditing() {
    setEditor(null);
    setSaveError("");
    setNewComment("");
  }

  const issueId = issue?.id;
  const history = useQuery({
    queryKey: ["issue-history", workspaceId, issueId],
    queryFn: () => api.workspaces.activity(workspaceId!, issueId!),
    enabled: isOpen && !!workspaceId && !!issueId && activityView === "history",
  });
  const historyEntries = history.data?.filter(entry => entry.entity_type === "issue" && entry.entity_id === issueId);
  useEffect(() => {
    setEditor(null);
    setSaveError("");
    setComments([]);
    setNewComment("");
    setActivityView("comments");
    if (!isOpen || !issueId) return;
    let active = true;
    api.comments.list(issueId).then(list => {
      if (active) setComments(list);
    }).catch(error => {
      if (active) console.error("Failed to load comments", error);
    });
    return () => { active = false; };
  }, [isOpen, issueId]);

  if (!issue) return null;

  const viewDetails = [
    [t("Status"), statuses.find(status => status.id === issue.status_id)?.name ?? issue.status_name],
    [t("Priority"), issue.priority],
    [t("Type"), issue.type],
    [t("Assignee"), issue.assignee_name ?? t("Unassigned")],
    [t("Sprint"), sprints.data?.find(sprint => sprint.id === issue.sprint_id)?.name ??
      (issue.sprint_id ? t("Current sprint") : t("No sprint"))],
    [t("Due date"), issue.due_date ? formatDate(issue.due_date.slice(0, 10)) : "—"],
  ];
  const visibleFields = cfg?.fields.filter(field => !field.issue_type || field.issue_type === issue.type) ?? [];

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editor || isUpdating) return;
    const { original, draft } = editor;
    if (!draft.title.trim()) {
      setSaveError(t("Enter an issue title."));
      return;
    }
    const fields = Object.fromEntries(
      Object.entries(draft).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(original[key as keyof IssueDraft])),
    ) as Partial<IssueDraft>;
    if (!Object.keys(fields).length) {
      cancelEditing();
      return;
    }
    if (fields.due_date) fields.due_date += "T00:00:00Z";

    setSaveError("");
    setIsUpdating(true);
    try {
      const updated = await api.issues.update(issue.id, fields);
      onIssueUpdated(updated);
      if (activityView === "history") void history.refetch();
      cancelEditing();
      toast("Issue updated", "success");
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : t("Failed to update issue"));
    } finally {
      setIsUpdating(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newComment.trim()) return;

    try {
      setIsSubmittingComment(true);
      const created = await api.comments.create(issue.id, { body: newComment.trim() });
      setComments((prev) => [...prev, created]);
      setNewComment("");
      toast("Comment posted", "success");
    } catch (err: any) {
      toast(err.message || "Failed to post comment", "error");
    } finally {
      setIsSubmittingComment(false);
    }
  };

  const handleDelete = async () => {
    setConfirmDelete(false);

    try {
      await api.issues.delete(issue.id);
      toast("Issue deleted", "success");
      onIssueDeleted();
      onClose();
    } catch (err: any) {
      toast(err.message || "Failed to delete issue", "error");
    }
  };

  const activity = (
    <div className="space-y-6">
    <Attachments issue={issue.id} readOnly={!draft}/>
    <IssueRelationsPanel issue={issue} statuses={statuses} readOnly={!draft} onChanged={() => onIssueUpdated(issue)} />
    {/* Discussion / Comments Section */}
    <div className="space-y-3 pt-3 border-t border-border/60">
      <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
        <MessageSquare className="h-4 w-4 text-primary" />
        <span>Activity</span>
      </div>

      <div className="flex gap-2" role="group" aria-label="Issue activity view">
        <Button type="button" size="sm" variant={activityView === "comments" ? "default" : "outline"}
          aria-pressed={activityView === "comments"} onClick={() => setActivityView("comments")}>
          Comments ({comments.length})
        </Button>
        <Button type="button" size="sm" variant={activityView === "history" ? "default" : "outline"}
          aria-pressed={activityView === "history"} onClick={() => setActivityView("history")}>
          History
        </Button>
      </div>
      {activityView === "comments" ? <>
        {/* Comment list */}
        <div className="space-y-3">
          {comments.map((c) => (
            <div key={c.id} className="flex gap-2.5 text-xs bg-secondary/20 p-2.5 rounded-lg border border-border/40">
              <Avatar name={c.author_name} size="sm" className="shrink-0 mt-0.5" />
              <div className="space-y-1 flex-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-foreground">{c.author_name}</span>
                  <span className="text-xs text-muted-foreground">
                    {formatRelativeTime(c.created_at)}
                  </span>
                </div>
                <Markdown text={c.body}/>
              </div>
            </div>
          ))}

          {comments.length === 0 && (
            <div className="py-4 text-center text-xs text-muted-foreground/60 italic">
              No comments yet.
            </div>
          )}
        </div>

        {/* Add comment input */}
        {draft && <form onSubmit={handleAddComment} className="flex flex-col items-start gap-2">
          <MarkdownEditor className="w-full" label={t("Add a comment")} value={newComment} onChange={setNewComment} defaultMode="rich"/>
          <Button size="sm" type="submit" isLoading={isSubmittingComment} className="gap-1">
            <Send className="h-3.5 w-3.5" />
            <span>Post</span>
          </Button>
        </form>}
      </> : (
        <div className="space-y-2 text-sm" aria-live="polite">
          {history.isPending && <p>Loading issue history…</p>}
          {history.isError && <button type="button" className="text-primary underline" onClick={() => void history.refetch()}>Retry history</button>}
          {historyEntries?.length === 0 && <p className="text-muted-foreground">No recorded changes.</p>}
          {historyEntries?.map(entry => (
            <div key={entry.id} className="flex flex-wrap justify-between gap-2 rounded-lg border border-border p-2">
              <span>{entry.actor_name ?? "System"} · {entry.action}</span>
              <span className="text-muted-foreground">{formatRelativeTime(entry.created_at)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (isUpdating) return;
        if (draft) cancelEditing();
        else onClose();
      }}
      onKeyDown={event => {
        if (!draft || isUpdating || confirmDelete || !user || event.key !== "l" || event.defaultPrevented ||
            event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
            (event.target instanceof Element && event.target.closest("input,textarea,select,[contenteditable=true]"))) return;
        event.preventDefault();
        changeDraft({ assignee_id: user.id });
      }}
      title={issue.identifier}
      description={issue.project_key}
      maxWidth="issue"
    >
      <form className="space-y-6" onSubmit={handleSave}>
        <fieldset disabled={isUpdating} className="min-w-0 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          {draft ? (
            <label className="min-w-48 flex-1 space-y-1 text-sm font-medium">
              <span>{t("Title")}</span>
              <input type="text" autoFocus required maxLength={255} value={draft.title}
                onChange={event => changeDraft({ title: event.target.value })}
                className="w-full rounded-md border border-input bg-card px-2 py-1 text-base font-semibold" />
            </label>
          ) : <h3 className="min-w-0 flex-1 break-words text-xl font-semibold">{issue.title}</h3>}

          <div className="flex flex-wrap items-center gap-2">
          {draft ? <>
            <Button type="submit" size="sm" isLoading={isUpdating}>{t("Save")}</Button>
            <Button type="button" variant="outline" size="sm" onClick={cancelEditing}>{t("Cancel")}</Button>
          </> : (
            <Button type="button" size="sm" onClick={() => {
              const original = createDraft(issue);
              setEditor({ original, draft: original });
            }}>{t("Edit issue")}</Button>
          )}
          <Button type="button" variant="outline" size="sm" className="gap-1.5"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(new URL(issuePath(issue.id), window.location.origin).href);
                toast(t("Issue link copied"), "success");
              } catch {
                toast(t("Could not copy issue link"), "error");
              }
            }}>
            <Link2 className="h-4 w-4" aria-hidden="true" />
            {t("Copy issue link")}
          </Button>
          {draft && <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setConfirmDelete(true)}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            title="Delete issue"
          >
            <Trash2 className="h-4 w-4" />
          </Button>}
          </div>
        </div>

        {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
        <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)]">
          <div className="min-w-0 space-y-6">
            {/* Description Section */}
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">{t("Description")}</h3>
              {draft ? (
                <MarkdownEditor label={t("Edit description")} value={draft.description}
                  onChange={description => changeDraft({ description })} defaultMode="rich" />
              ) : <Markdown text={issue.description || "No description provided."}/>}
            </div>

            {!draft && activity}
          </div>
          <aside aria-label="Issue details" className="min-w-0 space-y-4 rounded-xl border border-border bg-secondary/30 p-4">
            <h3 className="text-sm font-semibold">Issue details</h3>
            {/* Metadata Controls Panel */}
            {draft ? <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-3 text-xs">
              {/* Status selector */}
              <div className="space-y-1">
                <span className="text-xs uppercase font-semibold text-muted-foreground tracking-wider">
                  {t("Status")}
                </span>
                <SelectBox fullWidth
                  aria-label={t("Status")}
                  value={draft.status_id}
                  unavailableLabel={issue.status_name}
                  onChange={event => changeDraft({ status_id: event.target.value })}
                  disabled={isUpdating}
                >
                  {statuses.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </SelectBox>
              </div>

              {/* Priority selector */}
              <div className="space-y-1">
                <span className="text-xs uppercase font-semibold text-muted-foreground tracking-wider">
                  {t("Priority")}
                </span>
                <SelectBox fullWidth
                  aria-label={t("Priority")}
                  value={draft.priority}
                  onChange={event => changeDraft({ priority: event.target.value })}
                  disabled={isUpdating}
                >
                  {Array.from(new Set([issue.priority,...(cfg?.priorities??[])])).map(v=><option key={v}>{v}</option>)}
                </SelectBox>
              </div>

              {/* Type selector */}
              <div className="space-y-1">
                <span className="text-xs uppercase font-semibold text-muted-foreground tracking-wider">
                  {t("Type")}
                </span>
                <SelectBox fullWidth
                  aria-label={t("Type")}
                  value={draft.type}
                  onChange={event => changeDraft({ type: event.target.value })}
                  disabled={isUpdating}
                >
                  {Array.from(new Set([issue.type, draft.type, ...(cfg?.types ?? [])])).map(value => <option key={value} value={value}>{value}</option>)}
                </SelectBox>
              </div>
            </div> : (
              <dl className="grid grid-cols-2 gap-3 text-sm">
                {viewDetails.map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="break-words font-medium">{value}</dd>
                  </div>
                ))}
              </dl>
            )}

            {/* Labels Section */}
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider">{t("Labels")}</h4>
              {draft ? (
                <ProjectLabelPicker selected={draft.labels} toggle={id => changeDraft({
                  labels: draft.labels.includes(id) ? draft.labels.filter(label => label !== id) : [...draft.labels, id].sort(),
                })} />
              ) : issue.labels?.length ? (
                <div className="flex flex-wrap gap-2">
                  {issue.labels.map(label => <LabelBadge key={label.id} label={label} />)}
                </div>
              ) : <p className="text-xs text-muted-foreground/60 italic">No labels</p>}
            </div>

            {Object.entries(issue.custom_values??{}).some(([id])=>cfg && !cfg.fields.some(f=>f.id===id)) && <details><summary>Archived field values</summary>{Object.entries(issue.custom_values??{}).filter(([id])=>!cfg?.fields.some(f=>f.id===id)).map(([id,value])=><p key={id} className="text-sm">{id}: {String(value??"")}</p>)}</details>}
            {draft && <CustomFields fields={cfg?.fields ?? []} kind={draft.type}
              values={draft.custom_values} change={custom_values => changeDraft({ custom_values })} />}
            {!draft && visibleFields.length > 0 && (
              <dl className="space-y-2 border-t border-border pt-3 text-sm">
                {visibleFields.map(field => {
                  const value = issue.custom_values?.[field.id];
                  const options = Array.isArray(value) ? value.map(option => field.option_labels?.[option] || option).join(", ") : value;
                  const display = typeof options === "string" && !Array.isArray(value)
                    ? field.option_labels?.[options] || options : options;
                  return (
                    <div key={field.id}>
                      <dt className="text-xs text-muted-foreground">{field.label}</dt>
                      <dd className="break-words">{display == null || display === "" ? "—" : display}</dd>
                    </div>
                  );
                })}
              </dl>
            )}
            <div className="space-y-3 border-t border-border pt-3">
              {draft && <>
              <label className="block space-y-1 text-xs font-medium">
                Assignee
                <SelectBox fullWidth value={draft.assignee_id ?? ""} unavailableLabel={issue.assignee_name ?? "Current assignee"}
                  disabled={isUpdating || members.isPending || members.isError}
                  onChange={event => changeDraft({ assignee_id: event.target.value || null })}>
                  <option value="">{members.isPending ? "Loading assignees…" : "Unassigned"}</option>
                  {members.data?.map(member => <option key={member.user_id} value={member.user_id}>{member.name}</option>)}
                </SelectBox>
              </label>
              {user && draft.assignee_id !== user.id && (
                <button type="button" disabled={isUpdating} className="text-xs text-primary underline"
                  onClick={() => changeDraft({ assignee_id: user.id })}>Assign to me</button>
              )}
              {members.isError && <button type="button" className="block text-xs text-primary underline" onClick={() => void members.refetch()}>Retry assignees</button>}
              <label className="block space-y-1 text-xs font-medium">
                Sprint
                <SelectBox fullWidth value={draft.sprint_id ?? ""} unavailableLabel="Current sprint"
                  disabled={isUpdating || sprints.isPending || sprints.isError}
                  onChange={event => changeDraft({ sprint_id: event.target.value || null })}>
                  <option value="">{sprints.isPending ? "Loading sprints…" : "No sprint"}</option>
                  {sprints.data?.filter(sprint => sprint.status !== "completed" || sprint.id === issue.sprint_id)
                    .map(sprint => <option key={sprint.id} value={sprint.id}>{sprint.name}</option>)}
                </SelectBox>
              </label>
              {sprints.isError && <button type="button" className="text-xs text-primary underline" onClick={() => void sprints.refetch()}>Retry sprints</button>}
              <DateField label="Due date" value={draft.due_date ?? ""}
                onChange={date => changeDraft({ due_date: date || null })}/>
              </>}
              <dl className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <dt className="text-muted-foreground">Reporter</dt>
                <dd>{issue.reporter_name}</dd>
              </dl>
            </div>
            <p className="text-xs text-muted-foreground">Created {formatRelativeTime(issue.created_at)}</p>
          </aside>
        </div>
        </fieldset>
      </form>
      {draft && <div className="mt-6">{activity}</div>}
      {confirmDelete && <ConfirmAction title="Delete issue?" description={`“${issue.title}” will be archived.`} action="Delete issue" onCancel={() => setConfirmDelete(false)} onConfirm={handleDelete} />}
    </Modal>
  );
}
